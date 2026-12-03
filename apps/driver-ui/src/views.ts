import { tripCaption } from "./tripIdentity.js";
import { gpsRecovery } from "./gpsRecovery.js";
import { mapEta, mapPlaceholder, mapRouteAge, mapProgressStale, type MapObservation } from "./mapState.js";
import { icon, type IconName } from "./icons.js";
import { formatAge } from "./format.js";
import { allIndicators, environmentLabel, formatBytes, type Indicator, promotedFailures } from "./indicators.js";
import { ACTIONS, type ActionId, actionAvailability, type HomePlan, type HomeSecondary, type HomeTask, parked, type ScreenId, shiftEndedTrip } from "./screens.js";
import { ageNow, ageOfTimestamp, type Observed, serviceAnswering } from "./snapshot.js";

/** Tiny DOM helper: every string goes in as text, never as HTML. */
export function h(
  tag: string,
  props: { class?: string; onclick?: () => void; disabled?: boolean; label?: string; key?: string } = {},
  ...children: (Node | string | null | false)[]
): HTMLElement {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.key) el.dataset.renderKey = props.key;
  if (props.onclick) el.onclick = props.onclick;
  if (props.disabled !== undefined && el instanceof HTMLButtonElement) el.disabled = props.disabled;
  if (props.label) el.setAttribute("aria-label", props.label);
  for (const c of children) if (c !== null && c !== false) el.append(c);
  return el;
}

export interface Nav {
  go(screen: ScreenId | null): void;
  action(id: ActionId): void;
}

function dot(level: string): HTMLElement {
  return h("span", { class: `dot lv-${level}` });
}

function runLabel(o: Observed): string {
  const r = o.snapshot?.run;
  if (!serviceAnswering(o) || !o.snapshot) return "Trip status unknown";
  return tripCaption(r);
}

export function statusBar(o: Observed, nav: Nav, now = Date.now()): HTMLElement {
  const inds = allIndicators(o);
  // Storage joins the bar only when space or the queue needs attention (D12).
  const shown = inds.filter(
    (i) => i.key === "gps" || i.key === "network" || i.key === "cloud" || i.key === "queue" || (i.key === "storage" && storageAlert(i)),
  );
  const service = inds.find((i) => i.key === "service");
  const driver = !serviceAnswering(o)
    ? "Driver unknown"
    : o.snapshot?.session?.unlocked
      ? (o.snapshot.session.driverName ?? "Driver unlocked")
      : "Driver locked";
  const offline = o.snapshot?.network.status === "offline";
  return h(
    "header",
    { class: "bar" },
    h(
      "div",
      { class: "who" },
      h(
        "div",
        { class: "title" },
        brandBanner(),

      ),
      h("div", { class: "sub" }, [environmentLabel(o), driver].filter(Boolean).join(" · ")),
    ),
    service && service.level !== "ok" ? chip(service, () => nav.go("D01")) : null,
    h(
      "div",
      { class: "chips" },
      ...shown.map((i) => chip(i, () => nav.go(i.key === "network" && offline ? "D22" : "D21"))),
    ),
    h("time", { class: "clock" }, new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(now)),
  );
}

function brandBanner(): HTMLElement {
  const img = document.createElement("img"); img.src = "./brand-banner.svg"; img.alt = "I.T.S.S.B."; img.className = "brand-banner"; return img;
}

function storageAlert(i: Indicator): boolean {
  return i.key === "storage" && (i.level === "warn" || i.level === "problem");
}

function chip(i: Indicator, onclick: () => void): HTMLElement {
  return h(
    "button",
    { class: `chip lv-${i.level}`, onclick, label: `${i.label}: ${i.value}` },
    icon(i.key === "network" ? "wifi" : i.key === "cloud" ? "cloud" : i.key === "gps" ? "pin" : "device"),
    h("span", {}, h("span", { class: "k" }, i.label), h("span", { class: "v" }, i.value)),
  );
}

function checkList(items: Indicator[]): HTMLElement {
  return h(
    "div",
    { class: "checks" },
    ...items.map((i) =>
      h(
        "div",
        { class: `check lv-${i.level}` },
        dot(i.level),
        h("span", { class: "k" }, `${i.label}: ${i.value}`),
        h("span", { class: "d" }, i.detail),
      ),
    ),
  );
}

/** D01: startup and self-check. Also shown whenever the service stops answering. */
export function startupView(o: Observed): HTMLElement {
  const first = o.snapshot === null;
  const heading = first && !o.pollFailed ? "Starting up" : "Device service not answering";
  const body =
    first && !o.pollFailed
      ? "Checking the device, GPS receiver, internet, school server, and local storage."
      : "This screen cannot get current information from the bus device. Positions may still be saving; " +
        "restart the device if this does not clear in a minute, and follow your school's procedure.";
  return h(
    "main",
    { class: "page" },
    h("h1", {}, heading),
    h("p", { class: "muted" }, body),
    h("div", { class: "card" }, checkList(allIndicators(o))),
  );
}

/** What each lead task says. The four original action names stay exact (docs/05 §2). */
const HOME_TASKS: Record<HomeTask, { name: string; detail: string; icon: IconName }> = {
  setupShift: { name: "Set up shift", detail: "Save a PIN; the office approves the pairing code.", icon: "driver" },
  unlock: { name: "Unlock driver", detail: "Your driver PIN opens your trips.", icon: "driver" },
  endAfterShift: { name: "Shift ended · End trip", detail: "End this trip with your shift PIN while stopped.", icon: "route" },
  confirmParked: { name: "Confirm parked", detail: "Starting a trip and the stop screen need the bus parked.", icon: "pin" },
  continueRecording: { name: "Continue recording", detail: "Finish the route recording before the next trip.", icon: "pin" },
  reviewLastTrip: { name: "Resolve last-trip issue", detail: "The school refused the last trip's end. See what to tell the office.", icon: "messages" },
  startRoute: { name: "Start Route", detail: "Prepare the route, then start the trip.", icon: "play" },
  atStop: { name: "At this stop", detail: "Check for a nearby stop and see its students.", icon: "pin" },
};

/**
 * D05: the driver's next permitted task first, then the trip in progress, then the
 * smaller actions (audit A2-DRV-05). The lead follows `plan`; it is never disabled.
 */
export function dashboardView(o: Observed, nav: Nav, plan: HomePlan, task: (task: HomeTask | "endRun") => void,
  extra: (HTMLElement | null)[] = [], live?: MapObservation, onNotices?: () => void): HTMLElement {
  const notices = extra.filter((x): x is HTMLElement => x !== null && x.tagName !== "BUTTON");
  const motion = parked(o) ? "Parked" : o.snapshot?.motion?.state === "stopped" ? "Stopped · confirm parked" : "Motion unknown";
  const icons: Record<ActionId, IconName> = { startRoute: "play", recordRoute: "pin", showQr: "qr", showStudents: "students" };
  const lead = plan.primary ? HOME_TASKS[plan.primary] : null;
  const tile = (id: HomeSecondary): HTMLElement => {
    if (id === "endRun") {
      const ready = parked(o);
      return h("button", { class: "action action-endRun", disabled: !ready, onclick: () => task("endRun"),
        label: ready ? "End run" : "End run, unavailable: Stop safely and confirm the bus is parked." },
      icon("route"), h("span", { class: "name" }, "End run"), ready ? null : h("span", { class: "why" }, "Stop safely and confirm the bus is parked."));
    }
    const a = ACTIONS.find((candidate) => candidate.id === id)!;
    const av = actionAvailability(o, a.id);
    return h("button", {
      class: `action action-${a.id}`, disabled: !av.enabled,
      onclick: () => nav.action(a.id), label: av.enabled ? a.label : `${a.label}, unavailable: ${av.reason}`,
    }, icon(icons[a.id]), h("span", { class: "name" }, a.label),
    av.reason ? h("span", { class: "why" }, av.reason) : null);
  };
  return h("main", { class: "page cockpit" },
    h("div", { class: "cockpit-heading" },
      h("h1", {}, acceptedTripIdentity(o, live)?.busLabel ?? live?.data?.routeMap?.busLabel ?? "School bus"),
      h("span", { class: `motion-badge ${parked(o) ? "lv-ok" : ""}` }, icon("pin"), motion), ...extra.filter((x) => x?.tagName === "BUTTON"),
      o.snapshot?.recording && plan.primary !== "continueRecording" ? h("button", { class: "btn", onclick: () => nav.action("recordRoute"),
        disabled: !actionAvailability(o, "recordRoute").enabled }, "Continue recording") : null,
      notices.length ? h("button", { class: "btn", onclick: onNotices ?? (() => {}) }, notices.some((n) => n.textContent?.includes("cancelled")) ? "Run cancelled · Details" : `Notices (${notices.length})`) : null),
    h("div", { class: "cockpit-grid" },
      h("div", { class: plan.trip ? "actions with-trip" : "actions" },
        // The stage's one permitted task, or what is true when there is none.
        lead
          ? h("button", { class: `action action-primary action-${plan.primary}`, onclick: () => task(plan.primary!), label: lead.name },
            icon(lead.icon), h("span", { class: "name" }, lead.name), h("span", { class: "why" }, lead.detail))
          : h("div", { class: "home-info" }, h("h2", {}, plan.info?.title ?? ""), h("p", { class: "muted" }, plan.info?.detail ?? "")),
        plan.trip ? tripContext(o, live) : null,
        h("div", { class: "secondary" }, ...plan.secondary.map(tile))),
      // During a trip its route and next stop lead on the left; the map keeps the map.
      routePanel(o, live, { stop: !plan.trip })));
}

function tripCard(eyebrow: string, title: string, detail: string): HTMLElement {
  return h("section", { class: "trip-context card" }, h("span", { class: "eyebrow" }, eyebrow), h("strong", {}, title), h("span", { class: "muted" }, detail));
}

function acceptedTripIdentity(o: Observed, live?: MapObservation) {
  return serviceAnswering(o) && !live?.denied && o.snapshot?.session?.unlocked === true
    ? o.snapshot.run?.tripIdentity : undefined;
}

/** The current stop and its freshness, when an unlocked driver has route details. */
export function tripContext(o: Observed, live?: MapObservation): HTMLElement {
  const s = o.snapshot;
  if (s?.session?.unlocked !== true) {
    const after = shiftEndedTrip(o) ? s?.capabilities?.endAfterShift : undefined;
    const at = after?.shiftEndedAtMs ? ` at ${new Date(after.shiftEndedAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
    return after
      ? tripCard("Trip in progress", `The shift ${after.driverName ? `for ${after.driverName} ` : ""}ended${at}`, "Route details need a current driver shift.")
      : tripCard("Trip in progress", "This trip is still active", "Unlock when stopped to see its route and next stop.");
  }
  const data = live?.data;
  if (!data?.routeMap) {
    const shown = mapPlaceholder(o, live);
    return tripCard("Trip in progress", shown.title, shown.detail);
  }
  const now = performance.now();
  const next = data.stops.find((stop) => stop.stopId === data.routeMap?.nextStopId);
  const stale = live ? mapProgressStale(live, now) : true;
  const age = live ? mapRouteAge(live, now) : null;
  return tripCard(acceptedTripIdentity(o, live)?.routeLabel ?? data.routeMap.routeLabel,
    next ? `${stale ? "Last known next stop: " : "Next stop: "}${next.label}` : "Next stop unavailable",
    `${age === null ? "Progress age unknown" : `${stale ? "Last updated" : "Progress"} ${formatAge(age)}`} · ${live ? mapEta(live, now) : "ETA unavailable"}`);
}

export function routePanel(o: Observed, live?: MapObservation, opts: { stop?: boolean } = {}): HTMLElement {
  const data = live?.data;
  const next = data?.stops.find((s) => s.stopId === data.routeMap?.nextStopId);
  const unlocked = o.snapshot?.session?.unlocked === true;
  // Locked because the shift that started this trip ended: unlocking cannot help.
  const shiftEnded = !unlocked && o.snapshot?.run?.state === "active" && !!o.snapshot.capabilities?.endAfterShift;
  const placeholder = mapPlaceholder(o, live);
  const slot = h("div", { class: "live-map-slot" },
    h("div", { class: "map-placeholder" }, icon("route"),
      h("h2", {}, placeholder.title),
      h("p", { class: "muted" }, placeholder.detail)));
  slot.dataset.mapReady = String(unlocked && !!data && (!!data.position || !!data.routeMap?.path.length));
  // Home and driving put next stop and freshness in the trip card. Keep the
  // accepted trip name below the map, including when map data is unavailable.
  if (opts.stop === false) {
    const tripIdentity = acceptedTripIdentity(o, live);
    return h("aside", { class: "journey-panel" }, slot,
      tripIdentity ? h("p", { class: "muted trip-identity-wide" }, tripCaption({ tripIdentity })) : null);
  }
  const now = performance.now();
  const stale = live ? mapProgressStale(live, now) : true;
  const progressAge = live ? mapRouteAge(live, now) : null;
  const routeContext = data?.routeMap
    ? `${data.routeMap.routeLabel} · ${stale ? "last updated" : "progress"} ${formatAge(progressAge)}`
    : shiftEnded ? "They need a current driver shift" : !unlocked ? "Driver access required"
      : o.snapshot?.run ? "Waiting for approved route details" : "Start a route to see its stops";
  return h("aside", { class: "journey-panel" }, slot,
    h("div", { class: "map-stop" }, h("div", {},
      h("strong", {}, next ? `${stale ? "Last known next stop: " : ""}${next.label}` : (shiftEnded ? "Route details unavailable" : !unlocked ? "Unlock to see route details" : o.snapshot?.run ? "Next stop unavailable" : "No active route")),
      h("p", { class: "muted" }, routeContext)),
      h("span", { class: "eta" }, live ? mapEta(live, now) : "ETA unavailable")));
}

/** Navigation changes views only; the existing state machine still enforces motion and access. */
export function navigation(o: Observed, screen: ScreenId, nav: Nav): HTMLElement {
  const unlocked = o.snapshot?.session?.unlocked === true;
  const reportReason = shiftEndedTrip(o) ? "Shift ended: ask the office" : !unlocked ? "Unlock first" : !parked(o) ? "Park safely first"
    : o.snapshot?.run?.state !== "active" ? "Start a trip first" : null;
  const items: { label: string; icon: IconName; active: boolean; click: () => void }[] = [
    { label: "Home", icon: "home", active: screen === "D05" || screen === "D13", click: () => nav.go(null) },
    { label: "Saved routes", icon: "route", active: screen === "D06", click: () => nav.go("D06") },
    { label: "Report delay", icon: "messages", active: screen === "D20", click: () => nav.go("D20") },
    { label: "Device", icon: "settings", active: screen === "D21" || screen === "D22", click: () => nav.go("D21") },
  ];
  const el = h("nav", { class: "bottom-nav", label: "Main navigation" }, ...items.map((item) => {
    const words = h("span", { class: "nav-words" }, item.label);
    const button = h("button", { class: `nav-item ${item.active ? "selected" : ""}`, onclick: item.click, label: item.label }, icon(item.icon), words);
    if (item.active) button.setAttribute("aria-current", "page");
    if (item.icon === "messages" && reportReason) {
      const reason = h("small", { class: "nav-reason" }, reportReason);
      reason.id = "report-nav-prerequisite";
      button.setAttribute("aria-describedby", reason.id);
      words.append(reason);
    }
    // While driving only read-only help remains reachable. Unlock is offered only by the driving view's fresh-stop control.
    if ((item.icon === "messages" && reportReason !== null) || (screen === "D13" && item.icon !== "home")) (button as HTMLButtonElement).disabled = true;
    return button;
  }));
  return el;
}

/** Compatibility copy when no map response has arrived yet. */
export const NEXT_STOP = {
  title: "Next stop unavailable",
  detail: "Waiting for the approved route and current progress from the school server. At this stop is available once parked.",
} as const;

/** D13: driving view. Read-only; no complex control is rendered at all. */
export function drivingView(o: Observed, nav: Nav, extra: (HTMLElement | null)[] = [], live?: MapObservation): HTMLElement {
  const motion = o.snapshot?.motion?.state ?? "unknown";
  const recovery = gpsRecovery(o);
  const offline = o.snapshot?.network.status === "offline";
  // Normal health stays in the compact status bar above; only a failure the
  // driver must act on is promoted here (audit A2-DRV-05).
  const failures = promotedFailures(o);
  return h(
    "main",
    { class: "page" },
    recovery ? h("section", { class: "journey-panel gps-recovery card stack" },
      h("h2", {}, recovery.title),
      h("p", {}, recovery.identity),
      h("p", { class: "muted" }, recovery.fix),
      h("p", { class: "muted" }, "New usable positions need GPS recovery. Family receipt is not confirmed here; see the saved-location queue separately."),
      h("h3", {}, "Contact the transport office"),
      h("p", {}, recovery.office, recovery.supportId ? ` · Trip support ID: ${recovery.supportId}` : null),
      h("p", { class: "muted" }, recovery.next),
    ) : live ? routePanel(o, live, { stop: false }) : null,
    failures.length ? h("div", { class: "glance promoted" }, ...failures.map((i) =>
      h("div", { class: `tile lv-${i.level}` },
        h("span", { class: "head" }, dot(i.level), i.label),
        h("span", { class: "v" }, i.value),
        h("span", { class: "d" }, i.detail)))) : null,
    // First on the road: where this trip goes next, and how fresh that is.
    live ? tripContext(o, live) : null,
    h(
      "div",
      { class: "drive-notes" },
      h(
        "div",
        { class: "card" },
        h("h2", {}, motion === "moving" ? "Driving" : motion === "stopped" ? "Stopped" : "Motion unknown"),
        h(
          "p",
          { class: "muted" },
          motion === "moving"
            ? "Controls are locked while the bus moves."
            : motion === "stopped"
              ? "Controls stay locked until the driver confirms the bus is parked."
              : "Controls stay locked until the bus is known to be stopped.",
        ),
      ),
      h(
        "div",
        { class: "card" },
        h("h2", {}, `Next stop: ${NEXT_STOP.title.toLowerCase()}`),
        h("p", { class: "muted" }, NEXT_STOP.detail),
      ),
    ),
    h(
      "div",
      { class: "row" },
      ...extra,
      offline ? h("button", { class: "btn", onclick: () => nav.go("D22") }, "Offline: what still works") : null,
    ),
  );
}

export const NOT_AVAILABLE = "not available on this device";
export const NOT_REPORTED = "not reported by this device software";

const mb = (bytes: number | null | undefined) =>
  bytes === null || bytes === undefined
    ? NOT_AVAILABLE
    : bytes >= 1e9
      ? `${(bytes / 1e9).toFixed(2)} GB`
      : `${(bytes / 1e6).toFixed(1)} MB`;

/**
 * D21 measurements (docs/13 §10): upload retries, memory, temperature and
 * database size. An older service omits them ("not reported"); a value this
 * Pi cannot read is null ("not available"). Nothing is shown as zero or
 * healthy by default.
 */
export function measurementRows(o: Observed): [string, string][] {
  const s = o.snapshot;
  if (!s) return [];
  const u = s.upload;
  const sys = s.system;
  const uploads: [string, string][] = u
    ? [
        ["Upload failures in a row", String(u.consecutiveFailures)],
        ["Upload retries since start", String(u.retriesSinceStart)],
        [
          "Last upload error",
          u.lastErrorClass === null ? "none since start" : `${u.lastErrorClass}, ${formatAge(ageOfTimestamp(u.lastErrorAtMs, o))}`,
        ],
      ]
    : [["Upload retries", NOT_REPORTED]];
  const system: [string, string][] = sys
    ? [
        ["Service memory", mb(sys.processRssBytes)],
        ["Memory available", mb(sys.memAvailableBytes)],
        ["CPU temperature", sys.cpuTemperatureC == null ? NOT_AVAILABLE : `${sys.cpuTemperatureC.toFixed(1)} °C`],
        ["Database size", mb(sys.databaseBytes)],
      ]
    : [["Memory, temperature, database", NOT_REPORTED]];
  return [...uploads, ...system];
}

/** D21: GPS and device diagnostics. Read-only; no coordinates are shown. */
export function diagnosticsView(o: Observed, nav: Nav): HTMLElement {
  const s = o.snapshot;
  const kv: [string, string][] = s
    ? [
        ["Device software", `v${s.process.version}, up ${Math.floor(s.process.uptimeS / 60)} min`],
        ["Process session", s.process.bootId.slice(0, 8)],
        ["GPS service", s.gps.gpsd + (s.gps.gpsdError ? ` (${s.gps.gpsdError})` : "")],
        ["Receivers", s.gps.receivers === null || s.gps.receivers === undefined ? "not reported yet" : String(s.gps.receivers)],
        ["Last GPS report", formatAge(ageNow(s.gps.lastReportAgeMs, o))],
        ["Last valid fix", formatAge(ageNow(s.gps.lastValidFixAgeMs, o))],
        ["Last rejected report", s.gps.lastRejectReason ?? "none"],
        ["Last internet check", formatAge(ageOfTimestamp(s.network.lastCheckedAtMs, o))],
        ["Last server success", formatAge(ageOfTimestamp(s.backend.lastOkAtMs, o))],
        [
          "Locations (all trips on this bus)",
          `${s.outbox.pending ?? "?"} waiting, ${s.outbox.acknowledged ?? "?"} accepted, ${s.outbox.rejected ?? "?"} rejected`,
        ],
        [
          "Free space",
          s.storage?.disk.freeBytes == null
            ? "not measured yet"
            : `${formatBytes(s.storage.disk.freeBytes)} (warning below ${formatBytes(s.storage.disk.warnFreeBytes)}, reduced recording below ${formatBytes(s.storage.disk.criticalFreeBytes)})`,
        ],
        ...measurementRows(o),
        ["Trip", runLabel(o)],
        ...(serviceAnswering(o) && s.run ? [["Active trip support ID", s.run.runId] as [string, string]] : []),
        ...(serviceAnswering(o) && s.lastEndedRun ? [["Last trip support ID", s.lastEndedRun.runId] as [string, string]] : []),
      ]
    : [];
  return h(
    "main",
    { class: "page diagnostics-page" },
    h("div", { class: "row" }, h("button", { class: "btn back", onclick: () => nav.go(null) }, "Back"), h("h1", {}, "GPS and device diagnostics")),
    h(
      "div",
      { class: "drive" },
      h("div", { class: "card" }, checkList(allIndicators(o))),
      h("dl", { class: "card kv" }, ...kv.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    ),
  );
}

function records(n: number | null): string {
  if (n === null) return "An unknown number of locations are";
  return n === 1 ? "1 location is" : `${n} locations are`;
}

/** D22: offline bus operation. Says what is saved and what cannot be confirmed. */
export function offlineView(o: Observed, nav: Nav): HTMLElement {
  const s = o.snapshot;
  const pending = s?.outbox.pending ?? null;
  const lastOk = s ? ageOfTimestamp(s.backend.lastOkAtMs, o) : null;
  const active = s?.run?.state === "active";
  return h(
    "main",
    { class: "page" },
    h("div", { class: "row" }, h("button", { class: "btn back", onclick: () => nav.go(null) }, "Back"), h("h1", {}, "Offline bus operation")),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Saved on this device"),
      h(
        "p",
        {},
        active
          ? `The active run keeps recording here. ${records(pending)} waiting to sync and will send when the internet returns.`
          : `${records(pending)} waiting to sync.`,
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Not confirmed right now"),
      h(
        "p",
        {},
        (lastOk === null
          ? "The school server has not accepted data from this bus since the device started. "
          : `The school server last accepted data from this bus ${formatAge(lastOk)}. `) +
          "Families see the bus's last known position and its age, not where it is now. " +
          "A new run cannot start until the internet returns.",
      ),
    ),
  );
}

export function noticesView(notes: HTMLElement[], back: () => void): HTMLElement {
  return h("main", { class: "page" }, h("div", { class: "row" }, h("button", { class: "btn back", onclick: back }, "Back"), h("h1", {}, "Run notices")),
    h("div", { class: "list" }, ...notes.map((note) => h("div", { class: "item" }, note))));
}
