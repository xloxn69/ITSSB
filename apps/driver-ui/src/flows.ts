import { tripCaption } from "./tripIdentity.js";
import { DRAFT_FILTERS, type DraftFilter, type DraftLibraryItem, type DraftLibraryState } from "./draftLibrary.js";
import type { LockoutState, SessionInfo } from "./api.js";
import { formatAge, formatDuration } from "./format.js";
import { cloudIndicator, gpsIndicator, type Indicator, networkIndicator, queueIndicator, storageIndicator } from "./indicators.js";
import { routeSvg } from "./routeMap.js";
import { editBlocked, parked, type ScreenId, unlockOfferedWhileStopped, recordingActive } from "./screens.js";
import { serviceAnswering, type CapabilitiesPart, type DraftDetail, type DraftSummary, type EndedRun, type Observed, type PositionCounts, type TripDeliveryCounts } from "./snapshot.js";
import { choicesPaged } from "./pagination.js";
import { h } from "./views.js";
import { textKeyboard } from "./textEntry.js";

/**
 * Driver unlock (D04), route recording (D06-D10) and review status (D11). Views only: every
 * button calls the controller, and the device service decides.
 */

export interface UiState {
  draftId: string | null;
  detail: DraftDetail | null;
  detailAt: number | null;
  detailError: string | null;
  detailLoading: boolean;
  library: DraftLibraryState;
  pinDriverId: string | null;
  pin: string;
  name: string;
  direction: "to_school" | "from_school";
  renameStopId: string | null;
  confirmRemoveStopId: string | null;
  message: { kind: "ok" | "problem" | "pending"; text: string } | null;
  busy: boolean;
  routeVersionId: string | null;
  /** The trip the driver last tried to end after their shift, so its receipt survives the trip ending. */
  endingRunId: string | null;
  reviewTripDelivery: boolean;
  tripCloseoutReady: boolean;
}

export interface Controller {
  go(screen: ScreenId | null): void;
  set(patch: Partial<UiState>): void;
  unlock(): void;
  lock(): void;
  confirmParked(): void;
  openDraft(d: DraftSummary): void;
  filterDrafts(filter: DraftFilter): void;
  pageDrafts(next: boolean): void;
  refreshDrafts(): void;
  archiveDraft(draft: DraftLibraryItem): void;
  startRecording(): void;
  markStop(): void;
  finish(): void;
  submitDraft(): void;
  reviseDraft(): void;
  refreshReview(): void;
  refreshDetail(): void;
  renameStop(stopId: string): void;
  moveStop(stopId: string, position: number): void;
  removeStop(stopId: string): void;
  startRun(): void;
  endRun(): void;
  endAfterShift(): void;
}

const DIRECTION_WORDS = { to_school: "To school", from_school: "From school" } as const;

// ── Review state words (D06, D10, D11) ──────────────────────────────

/** Drafts the server has accepted: their state is shown on D11. */
export const SENT_STATES: ReadonlySet<DraftSummary["submission"]> = new Set(["submitted", "approved", "rejected", "unknown"]);

/** Content is frozen once Submit is pressed: the server may already hold it. */
export function draftFrozen(d: DraftSummary): boolean {
  return d.submission !== "not_submitted";
}

/** One short line for the route library. Never says submitted before the server accepted it. */
export function submissionLabel(d: DraftSummary): string {
  if (d.status === "recording") return "Recording now";
  switch (d.submission) {
    case "pending":
      return "Saved on this device, waiting to send for review";
    case "refused":
      return "Not submitted: the school server refused it";
    case "submitted":
      return "Awaiting approval";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected by school staff";
    case "unknown":
      return "Not found on the school server";
    default:
      return "Draft, saved on this device, not submitted";
  }
}

export interface StatusLine {
  level: "ok" | "warn" | "problem";
  text: string;
}

/** The full review state with its age, for D10 and D11. `nowMs` is the device clock. */
export function submissionStatus(d: DraftSummary, nowMs: number): StatusLine {
  const x = d.submissionDetail ?? null;
  const checked = x?.reviewCheckedAtMs ?? null;
  const age = checked === null ? "not checked yet" : `checked ${formatAge(Math.max(0, nowMs - checked))}`;
  switch (d.submission) {
    case "pending": {
      const tries = x && x.attempts > 0 ? ` Tried ${x.attempts} time${x.attempts === 1 ? "" : "s"}.` : "";
      const why = x?.waitingReason ? ` ${x.waitingReason}` : "";
      return { level: "warn", text: `Saved on this device. Waiting to send to the school server for review. Not submitted yet.${tries}${why}` };
    }
    case "refused":
      return { level: "problem", text: `Not submitted. ${x?.problem ?? "The school server refused this draft."}` };
    case "submitted":
      return { level: "warn", text: `Submitted. Awaiting approval by school staff (${age}). Families don't see this route until it is approved.` };
    case "approved":
      return { level: "ok", text: `Approved by school staff (${age}). Approval does not assign it to this bus. Check Start trip for assigned routes; a run already started keeps its route.` };
    case "rejected":
      return {
        level: "problem",
        text: `Rejected by school staff (${age}). Read school feedback. Revise stop names or order; record a new path to change positions.`,
      };
    case "unknown":
      return { level: "problem", text: `The school server no longer has this draft (${age}). Ask your transport office.` };
    default:
      return { level: "warn", text: d.revision ? "Revision saved on this device. Original retained. Not submitted for review." : "Saved on this device. Not submitted for review." };
  }
}

/** Why Submit for review can't be pressed now, or null. */
export function submitBlocked(o: Observed, d: DraftSummary): string | null {
  const cap = o.snapshot?.capabilities?.submitRoute;
  if (cap?.available !== true) return cap?.reason ?? "This device software can't submit routes.";
  if (d.status !== "finished") return "Finish the recording first.";
  if (d.pointCount < 2) return "Too few points were recorded to submit. Record the route again.";
  if (d.stopCount === 0) return "Mark at least one stop to submit.";
  return editBlocked(o);
}

function message(ui: UiState): HTMLElement | null {
  if (!ui.message) return null;
  const level = ui.message.kind === "ok" ? "ok" : ui.message.kind === "pending" ? "warn" : "problem";
  return h("div", { class: `banner lv-${level}`, label: ui.message.text }, ui.message.text);
}

function header(title: string, back: () => void): HTMLElement {
  return h("div", { class: "row" }, h("button", { class: "btn back", onclick: back }, "Back"), h("h1", {}, title));
}

function button(text: string, onclick: () => void, opts: { primary?: boolean; disabled?: boolean; destructive?: boolean } = {}): HTMLElement {
  const cls = opts.primary ? "btn primary" : opts.destructive ? "btn destructive" : "btn";
  return h("button", { class: cls, onclick, disabled: opts.disabled ?? false }, text);
}

/** Confirm parked: offered only to an unlocked driver; the service still checks the fix. */
export function parkedControl(o: Observed, c: Controller, ui: UiState): HTMLElement | null {
  if (o.snapshot?.session?.unlocked !== true) {
    // A trip that outlived its shift leads to ending that trip, not to an unlock that cannot succeed.
    const afterShift = o.snapshot?.run?.state === "active" && o.snapshot.capabilities?.endAfterShift !== undefined;
    return unlockOfferedWhileStopped(o) ? button(afterShift ? "Shift ended · End trip" : "Unlock driver", () => c.go("D04"), { primary: true }) : null;
  }
  if (parked(o)) return h("span", { class: "pill lv-ok" }, "Parked");
  const motion = o.snapshot.motion?.state ?? "unknown";
  if (motion === "stopped") return button("Confirm parked", () => c.confirmParked(), { primary: true, disabled: ui.busy });
  return h("span", { class: "pill" }, motion === "moving" ? "Moving" : "Motion unknown: needs a GPS fix");
}

// ── D04 driver unlock ────────────────────────────────────────────────

export function unlockView(o: Observed, session: SessionInfo | null, ui: UiState, c: Controller,
  lockoutState: LockoutState = { remainingS: session?.lockoutRemainingS ?? 0, checking: session === null, error: null }): HTMLElement {
  const drivers = session?.drivers ?? [];
  const lockout = lockoutState.remainingS;
  const keypad = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "Delete"].map((k) =>
    h(
      "button",
      {
        class: "key",
        onclick: () =>
          c.set({ pin: k === "Clear" ? "" : k === "Delete" ? ui.pin.slice(0, -1) : (ui.pin + k).slice(0, 12) }),
      },
      k,
    ),
  );
  const afterShift = o.snapshot?.run?.state === "active" ? o.snapshot.capabilities?.endAfterShift : undefined;
  // Once that trip is no longer active, its own trip summary is the receipt.
  const receipt = (afterShift || o.snapshot?.run?.runId === ui.endingRunId) ? null : afterShiftOutcome(o, ui.endingRunId);
  return h(
    "main",
    { class: "page" },
    h("div", { class: "row" }, header(afterShift || receipt ? "Shift ended" : "Driver unlock", () => c.go(null)),
      o.snapshot?.capabilities?.manageShift?.available === true && !o.snapshot?.run && !recordingActive(o)
        ? button("Set up shift", () => c.go("D26")) : null),
    afterShift ? endAfterShiftCard(o, afterShift, ui, c, lockoutState, keypad)
    : receipt ? h("div", { class: "card" },
      h("h2", {}, receipt.kind === "ok" ? "Trip ended" : "This trip is over"),
      h("p", { class: `check-line lv-${receipt.kind === "ok" ? "ok" : receipt.kind === "problem" ? "problem" : "warn"}` }, receipt.text),
      h("p", { class: "muted" }, "Nothing else unlocks with the ended shift on this bus."))
    : drivers.length === 0
      ? h(
          "div",
          { class: "card" },
          h("h2", {}, "No drivers are set up on this device"),
          ui.message ? h("p", { class: `check-line lv-${ui.message.kind === "problem" ? "problem" : ui.message.kind === "pending" ? "warn" : "ok"}` }, ui.message.text) : null,
          h("p", { class: "muted" }, o.snapshot?.capabilities?.manageShift?.available === true
            ? "Choose Set up shift, save a PIN, then ask your transport office to approve the pairing code."
            : "Your transport office must configure shift setup for this bus. There is no default PIN."),
        )
      : h(
          "div",
          { class: "split" },
          h(
            "div",
            { class: "card" },
            h("h2", {}, "Who is driving?"),
            h("div", { class: "list choices" }, ...drivers.map((d) =>
              h(
                "button",
                {
                  class: `choice${ui.pinDriverId === d.driverId ? " selected" : ""}`,
                  onclick: () => c.set({ pinDriverId: d.driverId, pin: "", message: null }),
                },
                d.displayName,
              ),
            )),
            // Beside the keypad rather than under it, so the whole screen fits without scrolling.
            button(lockout > 0 ? `Try again in ${lockout} s` : lockoutState.checking ? "Checking lockout…" : "Unlock", () => c.unlock(), {
              primary: true,
              disabled: ui.busy || lockout > 0 || lockoutState.checking || ui.pinDriverId === null || ui.pin.length < 4,
            }),
            h("p", { class: lockoutState.error || ui.message?.kind === "problem" ? "check-line lv-problem" : "muted" },
              lockoutState.error ?? ui.message?.text ?? "Forgot your PIN? Ask your transport office to reset it."),
          ),
          h(
            "div",
            { class: "card" },
            h("div", { class: "pin", label: `${ui.pin.length} digits entered` }, ui.pin.length ? "•".repeat(ui.pin.length) : "Enter PIN"),
            h("div", { class: "keypad" }, ...keypad),
          ),
        ),
  );
}

/**
 * What the school has said about ending the trip the driver is ending after
 * their shift (docs/08 §6), read from the device's polled state for that run:
 * the latest end sent while the trip is still active, then that run's own trip
 * summary once it ended. Never a reply this screen happened to see once, so a
 * lost answer or a later change still reaches the driver.
 */
export function afterShiftOutcome(o: Observed, runId: string | null): UiState["message"] {
  const s = o.snapshot;
  if (!s || runId === null) return null;
  if (s.run?.runId === runId && s.run.state === "active") {
    const after = s.capabilities?.endAfterShift?.runId === runId ? s.capabilities.endAfterShift : undefined;
    // Refused on the bus before anything was sent, and nothing sent since.
    if (after?.notSent?.latest) return { kind: "problem", text: after.notSent.message
      ?? "Not sent: the bus moved or GPS went stale before the end could leave. Stop safely and end again." };
    const end = after?.end;
    if (!end) return null;
    if (end.status === "rejected") return { kind: "problem", text: end.message ?? "The school did not accept this end. The trip is still active on this bus." };
    return { kind: "pending", text: end.message ?? (end.sent === false
      ? "The end is saved on this bus but has not reached the school. The trip is still active."
      : "No answer from the school. The trip is still active on this bus and keeps reporting.") };
  }
  const last = s.lastEndedRun;
  if (last?.runId !== runId) return null;
  if (last.endedBy === "school") return { kind: "problem", text: "The school cancelled this trip. Ask the office about your next shift." };
  if (last.endSync === "accepted") return { kind: "ok", text: "Trip ended and confirmed by the school. Ask the office to approve your next shift." };
  return { kind: "pending", text: "Trip ended on this bus. The school has not confirmed it." };
}

/** The trip's end counts when the screen sent an end: sends, and ends refused before sending. */
export interface EndCounts { attempts: number; notSent: number }

/** Both end counts for the trip, from the polled state (0 when absent). */
export function afterShiftCounts(o: Observed, runId: string): EndCounts {
  const after = o.snapshot?.capabilities?.endAfterShift;
  const mine = after?.runId === runId ? after : undefined;
  return { attempts: mine?.end?.attempts ?? 0, notSent: mine?.notSent?.count ?? 0 };
}

/**
 * Whether the device has recorded an outcome for the trip's end since the
 * screen sent one (`since` were the counts then): a send with the school's
 * answer, a refusal on the bus before sending, or the trip is over. A "no
 * answer from the device" message gives way once this is true, so the reason
 * is never masked by a timeout on this screen.
 */
export function afterShiftAnswered(o: Observed, runId: string, since: EndCounts): boolean {
  const s = o.snapshot;
  if (!s) return false;
  if (s.run?.runId !== runId || s.run.state !== "active") return true;
  const now = afterShiftCounts(o, runId);
  return now.attempts > since.attempts || now.notSent > since.notSent;
}

/**
 * The trip outlived the shift that started it (docs/08 §6): the driver may end
 * only that trip with the shift PIN while stopped. Nothing else unlocks. The
 * school answers first: until it accepts, the trip stays active and reporting.
 */
function endAfterShiftCard(o: Observed, after: NonNullable<CapabilitiesPart["endAfterShift"]>, ui: UiState, c: Controller,
  lockoutState: LockoutState, keypad: HTMLElement[]): HTMLElement {
  const ended = after.shiftEndedAtMs ? ` at ${new Date(after.shiftEndedAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
  if (!after.available) {
    return h("div", { class: "card" },
      h("h2", {}, "This trip is still active"),
      h("p", { class: "check-line lv-problem" }, after.reason ?? "Ask the office to end this trip."),
      h("p", { class: "muted" }, "The bus keeps reporting its position until the trip ends."));
  }
  const lockout = lockoutState.remainingS;
  const stopped = o.snapshot?.motion?.state === "stopped";
  // This screen's own last action first (a wrong PIN, no answer from the
  // device), then what the device says the school answered for this trip.
  const status = ui.message ?? afterShiftOutcome(o, after.runId);
  return h("div", { class: "split" },
    h("div", { class: "card" },
      h("h2", {}, "This trip is still active"),
      // After a withdrawal only the saved end can go again: say so, and never offer a new end.
      after.resendOnly
        ? h("p", {}, `${after.reason ?? "The office withdrew this shift."} Enter your shift PIN. Nothing unlocks.`)
        : h("p", {}, `${after.driverName ? `The shift for ${after.driverName}` : "Your shift"} ended${ended}. You can still end this trip with your shift PIN. Nothing else unlocks.`),
      button(lockout > 0 ? `Try again in ${lockout} s` : after.resendOnly ? "Send saved end" : "End this trip", () => c.endAfterShift(), {
        primary: true,
        disabled: ui.busy || lockout > 0 || lockoutState.checking || ui.pin.length < 4 || !stopped,
      }),
      h("p", { class: status ? `check-line lv-${status.kind === "problem" ? "problem" : status.kind === "pending" ? "warn" : "ok"}` : "muted" },
        status?.text ?? (stopped ? "The school confirms the end before the trip stops reporting." : "Stop safely first. Ending needs a current GPS fix showing the bus is stopped."))),
    h("div", { class: "card" },
      h("div", { class: "pin", label: `${ui.pin.length} digits entered` }, ui.pin.length ? "•".repeat(ui.pin.length) : "Shift PIN"),
      h("div", { class: "keypad" }, ...keypad)));
}

// ── D06 route library ───────────────────────────────────────────────

export function libraryView(o: Observed, ui: UiState, c: Controller): HTMLElement {
  const blocked = editBlocked(o);
  const recording = o.snapshot?.recording;
  const filter = document.createElement("select");
  filter.className = "btn library-filter";
  filter.setAttribute("aria-label", "Saved route filter");
  filter.disabled = ui.busy;
  for (const [value, label] of Object.entries(DRAFT_FILTERS)) {
    const option = document.createElement("option");
    option.value = value; option.textContent = label; option.selected = value === ui.library.filter;
    filter.append(option);
  }
  filter.onchange = event => c.filterDrafts((event.currentTarget as HTMLSelectElement).value as DraftFilter);
  return h(
    "main",
    { class: "page draft-library" },
    h(
      "div",
      { class: "row" },
      button("Back", () => c.go(null)),
      h("h1", {}, "Saved routes"),
      filter,
      recording
        ? button("Continue recording", () => c.openDraft(recording), { primary: true })
        : button("Record a new route", () => c.go("D07"), { primary: true, disabled: blocked !== null }),
      blocked && !recording ? h("span", { class: "muted" }, blocked) : null,
      parkedControl(o, c, ui),
    ),
    message(ui),
    h("div", { class: "card" },
      h("p", { class: "muted" }, ui.library.total === null ? "Route recordings saved on this bus."
        : `${ui.library.total} ${DRAFT_FILTERS[ui.library.filter].toLowerCase()} route${ui.library.total === 1 ? "" : "s"} · Page ${ui.library.previous.length + 1}`),
      ui.library.error ? h("div", { class: "row" }, h("p", { class: "check-line lv-problem" }, ui.library.error), button("Retry library", () => c.refreshDrafts())) : null,
      ui.library.loading ? h("p", {}, "Loading…") : null,
      h("div", { class: "draft-library-rows" },
        ...(ui.library.drafts ?? []).map(d => h("div", { class: "row" },
          h("button", { class: "item", onclick: () => c.openDraft(d) },
            h("span", { class: "name" }, d.name),
            h("span", { class: "muted" }, `${DIRECTION_WORDS[d.direction]} · ${d.stopCount} stops · ${submissionLabel(d)}`)),
          d.archived || (d.status === "finished" && ["not_submitted", "approved", "rejected"].includes(d.submission))
            ? button(d.archived ? "Restore" : "Archive", () => c.archiveDraft(d), { disabled: ui.busy || blocked !== null }) : null,
        )),
        ui.library.drafts?.length === 0 ? h("p", {}, ui.library.total === 0 ? "No routes in this filter." : "No more routes on this page. Use Previous routes.") : null),
      h("div", { class: "pager" },
        button("Previous routes", () => c.pageDrafts(false), { disabled: ui.library.loading || ui.library.previous.length === 0 }),
        button("Refresh library", () => c.refreshDrafts(), { disabled: ui.library.loading }),
        button("Next routes", () => c.pageDrafts(true), { disabled: ui.library.loading || ui.library.error !== null || ui.library.nextCursor === null })),
      ui.library.filter === "archived" ? h("p", { class: "muted" }, "Archived routes stay on this bus until restored. Nothing is deleted or withdrawn from school review.") : null,
    ),
  );
}

// ── D07 record a new route ──────────────────────────────────────────

export function keyboard(value: string, onChange: (v: string) => void, max = 60,
  context = "route-name", label = "Edit route name"): HTMLElement {
  return textKeyboard(value, onChange, max, context, label);
}

export function newRecordingView(o: Observed, ui: UiState, c: Controller): HTMLElement {
  const gps = gpsIndicator(o);
  const blocked = editBlocked(o) ?? (gps.level === "ok" ? null : "Recording needs a current GPS fix.");
  return h(
    "main",
    { class: "page" },
    header("Record a new route", () => c.go("D06")),
    message(ui),
    h(
      "div",
      { class: "split text-entry-layout" },
      h(
        "div",
        { class: "card" },
        h("span", { class: "muted" }, "Route name"),
        h("div", { class: "field" }, ui.name || "Type a name"),
        h(
          "div",
          { class: "row" },
          ...(["to_school", "from_school"] as const).map((d) =>
            h("button", { class: `choice${ui.direction === d ? " selected" : ""}`, onclick: () => c.set({ direction: d }) }, DIRECTION_WORDS[d]),
          ),
        ),
        h("p", { class: `check-line lv-${gps.level}` }, `GPS: ${gps.value}. ${gps.detail}`),
        h(
          "p",
          { class: "muted" },
          "Points save on this device about once a second while you drive. Mark stops and edit names only when parked.",
        ),
        button("Start recording", () => c.startRecording(), { primary: true, disabled: ui.busy || blocked !== null || ui.name.trim() === "" }),
        blocked ? h("span", { class: "muted" }, blocked) : null,
      ),
      keyboard(ui.name, (v) => c.set({ name: v })),
    ),
  );
}

// ── D08 recording ───────────────────────────────────────────────────

export function recordingView(o: Observed, ui: UiState, c: Controller, nowMs: number): HTMLElement {
  const rec = o.snapshot?.recording ?? null;
  const d = ui.detail;
  const blocked = editBlocked(o);
  const gps = gpsIndicator(o);
  const lastPoint = rec?.lastPointCapturedAtMs ?? null;
  return h(
    "main",
    { class: "page" },
    message(ui),
    h(
      "div",
      { class: "drive" },
      h("div", { class: "card map" }, draftReadNotice(ui, c) ?? (d && d.path.length + d.stops.length > 0 ? routeSvg(d.path, d.stops, 720, 400) : h("p", { class: "muted" }, "No points yet. Points appear once the GPS has a fix."))),
      h(
        "div",
        { class: "card" },
        h("h2", { class: "one-line" }, rec ? `Recording: ${rec.name}` : "Recording"),
        h(
          "dl",
          { class: "kv" },
          ...(rec
            ? [
                ["Direction", DIRECTION_WORDS[rec.direction]],
                ["Elapsed", formatDuration(nowMs - rec.startedAtMs)],
                ["Points saved", String(rec.pointCount)],
                ["GPS gaps", String(rec.gapCount)],
                ["Last point", lastPoint === null ? "none yet" : formatAge(Math.max(0, nowMs - lastPoint))],
                ["Stops", String(rec.stopCount)],
              ]
            : []
          ).flatMap(([k, v]) => [h("dt", {}, k ?? ""), h("dd", {}, v ?? "")]),
        ),
        blocked
          ? h(
              "p",
              { class: "muted" },
              parked(o) ? blocked : `GPS: ${gps.value}. Recording continues while driving; park to mark a stop or finish.`,
            )
          : null,
        h(
          "div",
          { class: "row" },
          parkedControl(o, c, ui),
          button("Mark Stop", () => c.markStop(), { primary: true, disabled: ui.busy || blocked !== null }),
          button("Edit stops", () => c.go("D09"), { disabled: blocked !== null }),
          button("Finish", () => c.finish(), { disabled: ui.busy || blocked !== null }),
        ),
      ),
    ),
  );
}

// ── D09 edit stops ──────────────────────────────────────────────────

export function editStopsView(o: Observed, ui: UiState, c: Controller): HTMLElement {
  if (!ui.detail) return emptyDraftView("Stops in order", ui, c);
  const stops = ui.detail?.stops ?? [];
  const blocked =
    draftFrozen(ui.detail) ? "This original is frozen. After rejection, create a revision for stop names or order; record again to change positions." : ui.detailError ?? editBlocked(o);
  const renaming = stops.find((s) => s.stopId === ui.renameStopId);
  const back = () => c.go(ui.detail?.status === "recording" ? "D08" : "D10");
  if (renaming) {
    return h(
      "main",
      { class: "page" },
      header(`Rename stop ${renaming.position}`, () => c.set({ renameStopId: null })),
      h(
        "div",
        { class: "split text-entry-layout" },
        h(
          "div",
          { class: "card" },
          !ui.detailError ? h("span", { class: "muted" }, `Now: ${renaming.name}`) : null,
          h("div", { class: "field" }, ui.name || "Type a name"),
          draftReadNotice(ui, c) ?? message(ui),
          button("Save name", () => c.renameStop(renaming.stopId), { primary: true, disabled: ui.busy || blocked !== null || ui.name.trim() === "" }),
        ),
        keyboard(ui.name, (v) => c.set({ name: v }), 60, `stop-${renaming.stopId}`, "Edit stop name"),
      ),
    );
  }
  return h(
    "main",
    { class: "page" },
    header("Stops in order", back),
    message(ui),
    draftReadNotice(ui, c),
    blocked ? h("p", { class: "muted" }, blocked) : null,
    h(
      "div",
      { class: "card list" },
      ...(stops.length === 0
        ? [h("p", {}, "No stops marked yet.")]
        : stops.map((s) =>
            ui.confirmRemoveStopId === s.stopId
              ? h(
                  "div",
                  { class: "item confirm" },
                  h("span", { class: "name" }, `Remove stop ${s.position}, ${s.name}? Later stops move up. This cannot be undone.`),
                  h(
                    "div",
                    { class: "row" },
                    button("Remove", () => c.removeStop(s.stopId), { primary: true, disabled: ui.busy || blocked !== null }),
                    button("Cancel", () => c.set({ confirmRemoveStopId: null })),
                  ),
                )
              : h(
                  "div",
                  { class: "item" },
                  h("span", { class: "name" }, `${s.position}. ${s.name}`),
                  h(
                    "div",
                    { class: "row" },
                    button("Up", () => c.moveStop(s.stopId, s.position - 1), { disabled: ui.busy || blocked !== null || s.position === 1 }),
                    button("Down", () => c.moveStop(s.stopId, s.position + 1), { disabled: ui.busy || blocked !== null || s.position === stops.length }),
                    button("Rename", () => c.set({ renameStopId: s.stopId, name: s.name }), { disabled: blocked !== null }),
                    button("Remove", () => c.set({ confirmRemoveStopId: s.stopId }), { disabled: blocked !== null, destructive: true }),
                  ),
                ),
          )),
    ),
  );
}

// ── D10 review ──────────────────────────────────────────────────────

function draftReadNotice(ui: UiState, c: Controller): HTMLElement | null {
  if (!ui.detailError) return null;
  const age = ui.detailAt === null ? "" : ` Last loaded ${formatAge(Math.max(0, performance.now() - ui.detailAt))}.`;
  return h("div", { class: "banner lv-problem row" },
    h("span", {}, `${ui.detail ? "Could not refresh. " : ""}${ui.detailError}${age}`),
    button("Retry draft", () => c.refreshDetail(), { disabled: ui.detailLoading }),
  );
}

function emptyDraftView(title: string, ui: UiState, c: Controller): HTMLElement {
  return h("main", { class: "page" }, header(title, () => c.go("D06")),
    draftReadNotice(ui, c) ?? h("p", {}, "Loading…"));
}

/** Keep retained geometry explicitly aged without pushing recovery controls below the panel. */
function failedDraftView(title: string, ui: UiState, c: Controller): HTMLElement {
  return h("main", { class: "page" }, header(title, () => c.go("D06")),
    h("div", { class: "drive" }, draftMap(ui.detail!),
      h("div", { class: "card" }, draftReadNotice(ui, c))));
}

function draftFacts(d: DraftDetail): HTMLElement {
  const minutes = d.finishedAtMs ? formatDuration(d.finishedAtMs - d.startedAtMs) : "still recording";
  return h(
    "dl",
    { class: "kv" },
    ...[
      ["Direction", DIRECTION_WORDS[d.direction]],
      ["Duration", minutes],
      ["Points", String(d.pointCount)],
      ["GPS gaps", d.gapCount === 0 ? "none" : `${d.gapCount} (dashed: not measured travel)`],
      ["Stops", String(d.stops.length)],
    ].flatMap(([k, v]) => [h("dt", {}, k ?? ""), h("dd", {}, v ?? "")]),
  );
}

function draftMap(d: DraftDetail): HTMLElement {
  return h("div", { class: "card map" }, d.path.length + d.stops.length > 0 ? routeSvg(d.path, d.stops, 720, 400) : h("p", { class: "muted" }, "No points were recorded."));
}

function draftFeedback(d: DraftDetail): HTMLElement {
  return h("section", { class: "card draft-feedback", label: "School feedback" },
    h("h2", {}, "School feedback"),
    h("p", {}, d.submissionDetail?.decisionReason ?? "No reason was provided. Ask your transport office."),
  );
}

export function reviewView(o: Observed, ui: UiState, c: Controller, nowMs = Date.now()): HTMLElement {
  const d = ui.detail;
  if (!d) return emptyDraftView("Review route", ui, c);
  if (ui.detailError) return failedDraftView(`Review: ${d.name}`, ui, c);
  const status = submissionStatus(d, nowMs);
  const canSubmit = d.submission === "not_submitted" || d.submission === "refused";
  const blocked = canSubmit ? submitBlocked(o, d) : null;
  const heading = header(`Review: ${d.name}`, () => c.go("D06"));
  if (d.revision) heading.append(button("Original review", () => c.openDraft({ ...d, draftId: d.revision!.sourceDraftId, submission: "rejected" })));
  return h(
    "main",
    { class: "page draft-review" },
    heading,
    h(
      "div",
      { class: "drive" },
      d.submission === "rejected" ? draftFeedback(d) : draftMap(d),
      h(
        "div",
        { class: "card" },
        message(ui) ?? h("div", { class: `banner lv-${status.level}` }, status.text),
        draftFacts(d),
        h(
          "div",
          { class: "row" },
          canSubmit
            ? button(d.submission === "refused" ? "Submit again" : "Submit for review", () => c.submitDraft(), {
                primary: true,
                disabled: ui.busy || blocked !== null,
              })
            : null,
          SENT_STATES.has(d.submission) ? button("Review status", () => c.go("D11"), { primary: true }) : null,
          button(draftFrozen(d) ? "View stops" : "Edit stops", () => c.go("D09")),
        ),
        blocked ? h("p", { class: "muted" }, blocked) : null,
        d.submission === "not_submitted" ? h("p", { class: "muted" }, "Submitting sends this draft to school staff for review. Once submitted, its stops can't be changed.") : null,
      ),
    ),
  );
}

// ── D11 route awaiting approval ─────────────────────────────────────

const REVIEW_TITLES: Partial<Record<DraftSummary["submission"], string>> = {
  submitted: "Route awaiting approval",
  approved: "Route approved",
  rejected: "Route not approved",
  unknown: "Route review",
};

export function awaitingView(o: Observed, ui: UiState, c: Controller, nowMs = Date.now()): HTMLElement {
  const d = ui.detail;
  if (!d) return emptyDraftView("Route review", ui, c);
  if (ui.detailError) return failedDraftView(`Route review: ${d.name}`, ui, c);
  const status = submissionStatus(d, nowMs);
  const x = d.submissionDetail ?? null;
  return h(
    "main",
    { class: "page draft-review" },
    header(`${REVIEW_TITLES[d.submission] ?? "Route review"}: ${d.name}`, () => c.go("D06")),
    h(
      "div",
      { class: "drive" },
      d.submission === "rejected" ? draftFeedback(d) : draftMap(d),
      h(
        "div",
        { class: "card" },
        message(ui) ?? h("div", { class: `banner lv-${status.level}` }, status.text),
        h(
          "dl",
          { class: "kv" },
          ...[
            ["Direction", DIRECTION_WORDS[d.direction]],
            ["Stops", String(d.stopCount)],
            ["Submitted", x ? formatAge(Math.max(0, nowMs - x.queuedAtMs)) : "unknown"],
            ["Decided", x?.reviewedAtMs ? formatAge(Math.max(0, nowMs - x.reviewedAtMs)) : "not yet"],
          ].flatMap(([k, v]) => [h("dt", {}, k ?? ""), h("dd", {}, v ?? "")]),
        ),
        h(
          "div",
          { class: "row" },
          d.submission === "submitted" ? button("Check again", () => c.refreshReview(), { primary: true, disabled: ui.busy }) : null,
          button("View stops", () => c.go("D09")),
          d.submission === "rejected" && o.snapshot?.capabilities?.reviseRoute?.available === true
            ? button("Create revision", () => c.reviseDraft(), { primary: true, disabled: ui.busy || editBlocked(o) !== null }) : null,
          d.submission === "rejected" ? button("Record new path", () => c.go("D07"), { disabled: ui.busy || editBlocked(o) !== null }) : null,
        ),
      ),
    ),
  );
}

// ── D12 start-trip preflight ────────────────────────────────────────

function checkRow(label: string, level: string, text: string): HTMLElement {
  return h(
    "div",
    { class: `check lv-${level}` },
    h("span", { class: `dot lv-${level}` }),
    h("span", { class: "k" }, label),
    h("span", { class: "d" }, text),
  );
}

function ind(i: Indicator, ok: string): [string, string] {
  return [i.level === "ok" ? "ok" : i.level === "problem" ? "problem" : i.level === "unknown" || i.level === "off" ? "unknown" : "warn", i.level === "ok" ? ok : i.detail];
}

/** Below this, the start screen warns the shift may end during the trip. It never blocks a start. */
export const SHIFT_SHORT_MS = 60 * 60 * 1000;
/** Near the end of the shift during a trip, home and the driving view show a notice. */
export const SHIFT_ENDING_MS = 30 * 60 * 1000;

/** "25 min" or "2 h 10 min": a span of shift time, never a clock-like m:ss. */
export function shiftDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
}

/** Time left on the unlocked driver's managed shift, by the device's monotonic clock, or null. */
export function shiftLeft(o: Observed): { leftMs: number; at: string } | null {
  const s = o.snapshot?.session;
  if (s?.unlocked !== true || s.shiftRemainingMs == null) return null;
  const at = s.shiftEndsAtMs ? ` at ${new Date(s.shiftEndsAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "";
  return { leftMs: Math.max(0, s.shiftRemainingMs - (o.elapsedMs ?? 0)), at };
}

/** During a trip, once the driver's shift is close to ending: a notice, never a block. */
export function shiftEndingLine(o: Observed): { level: "warn"; text: string } | null {
  const shift = shiftLeft(o);
  if (shift === null || o.snapshot?.run?.state !== "active" || shift.leftMs > SHIFT_ENDING_MS) return null;
  return { level: "warn", text: `Your shift ends${shift.at} (${shiftDuration(shift.leftMs)} left). You can still end this trip afterward with your shift PIN.` };
}

/** The same notice as read-only text, so it also reaches a driver on the road (D13). */
export function shiftEndingNotice(o: Observed): HTMLElement | null {
  const line = shiftEndingLine(o);
  return line ? h("div", { class: `banner lv-${line.level}` }, line.text) : null;
}

/** Why Start is disabled, first reason first. */
export function startBlockers(o: Observed, routeVersionId: string | null, session?: SessionInfo | null): string[] {
  const cap = o.snapshot?.capabilities?.startRoute;
  const blockers: string[] = [];
  if (cap?.available !== true) blockers.push(cap?.reason ?? "This device cannot start runs.");
  if (routeVersionId === null) blockers.push("Choose a route.");
  else if (session !== undefined && !session?.routes?.some((r) => r.routeVersionId === routeVersionId)) blockers.push("Choose one of your assigned approved routes.");
  if (!serviceAnswering(o)) blockers.push("The device service is not answering.");
  if (o.snapshot?.run?.state === "active") blockers.push("A run is already active.");
  if (recordingActive(o)) blockers.push("Finish the route recording first.");
  const start = o.snapshot?.runStart;
  if (start?.pending && start.routeVersionId !== routeVersionId) blockers.push("Resend the earlier start on its original route.");
  // Only a failing save blocks a start. Low space or a long queue slows
  // recording (D12) but the run still records, so it warns instead.
  if (o.snapshot?.recorder?.fault) blockers.push("This device is not saving positions.");
  return blockers;
}

/** Each green preflight row must have evidence in the current response. */
export function preflightChecks(o: Observed, session: SessionInfo | null): [string, string, string][] {
  const storage = o.snapshot?.storage;
  const saving = storageIndicator(o);
  const driverKnown = serviceAnswering(o) && o.snapshot?.session?.unlocked === true && session?.driver != null;
  const storageCheck = saving.level === "off" && storage?.level === "ok"
    ? ["ok", "Space checked. Saving starts with the run."]
    : ind(saving, "Space checked. Saving starts with the run.");
  const shift = shiftLeft(o);
  const shiftText = shift === null ? "" : ` · shift ends${shift.at} (${shiftDuration(shift.leftMs)} left)`;
  const shiftShort = shift !== null && shift.leftMs < SHIFT_SHORT_MS;
  return [
    ["Driver", !driverKnown ? "unknown" : shiftShort ? "warn" : "ok", !driverKnown ? "Driver not confirmed."
      : shiftShort ? `${session.driver!.displayName}${shiftText}. Renew with the office now if the trip may run longer.`
        : `${session.driver!.displayName}${shiftText}`],
    ["Roster", "unknown", "Prepare the route to inspect its roster. An accepted start saves a fresh roster on this bus."],
    ["GPS", ...ind(gpsIndicator(o), "Current fix.")],
    ["Internet", ...ind(networkIndicator(o), "Online.")],
    ["School server", ...ind(cloudIndicator(o), "Reached recently; start still needs confirmation.")],
    ["Storage", storageCheck[0]!, storageCheck[1]!],
  ];
}

export function preflightView(o: Observed, session: SessionInfo | null, ui: UiState, c: Controller): HTMLElement {
  const routes = session?.routes ?? [];
  const pending = o.snapshot?.runStart?.pending === true;
  const blockers = startBlockers(o, ui.routeVersionId, session);
  const selected = routes.find((r) => r.routeVersionId === ui.routeVersionId);
  const bus = o.snapshot?.operatingHelp?.busLabel;
  return h(
    "main",
    { class: "page" },
    header("Start a run", () => c.go(null)),
    message(ui),
    pending
      ? h("div", { class: "banner lv-warn" }, "An earlier start is still waiting for the school server's answer. Start resends that same request; it cannot create a second run.")
      : null,
    h(
      "div",
      { class: "split" },
      h(
        "div",
        { class: "card" },
        h("h2", {}, "Route"),
        h("div", { class: "list choices" }, ...(routes.length === 0
          ? [h("p", { class: "muted" }, "No approved routes are assigned to you on this device.")]
          : routes.map((r) =>
              h(
                "button",
                { class: `choice${ui.routeVersionId === r.routeVersionId ? " selected" : ""}`, onclick: () => c.set({ routeVersionId: r.routeVersionId }) },
                r.label,
              ),
            ))),
        // Paged one route at a time, the selection can be off the visible page:
        // name the route Prepare and Start use on every page. Paging never changes it.
        choicesPaged(routes.length)
          ? h("p", { class: "selected-route" }, ...(selected
            ? ["Selected: ", h("strong", {}, selected.label), bus ? ` · ${bus}` : ""]
            : ["No route selected. Choose one above."]))
          : null,
        h("div", { class: "row" },
          button("Prepare route", () => c.go("D25"), { disabled: ui.routeVersionId === null || ui.busy || o.snapshot?.capabilities?.prepareRoute?.available !== true }),
          button(pending ? "Resend start" : "Start run", () => c.startRun(), { primary: true, disabled: ui.busy || blockers.length > 0 })),
        blockers[0] ? h("span", { class: "muted" }, blockers[0]) : null,
      ),
      h(
        "div",
        { class: "card checks" },
        ...preflightChecks(o, session).map(([label, level, text]) => checkRow(label, level, text)),
      ),
    ),
    h("p", { class: "muted" }, "Starting needs the school server to answer. A new run never starts from this device alone."),
  );
}

// ── D23 end-trip confirmation ───────────────────────────────────────

function tripDeliveryStatus(counts: TripDeliveryCounts | null | undefined): Pick<Indicator, "level" | "detail"> {
  if (!counts) return { level: "unknown", detail: "Waiting and refused counts unknown." };
  const level = counts.refused > 0 ? "problem" : counts.waiting > 0 ? "warn" : "ok";
  return { level, detail: `${counts.waiting} waiting · ${counts.refused} refused` };
}

export function endConfirmView(o: Observed, ui: UiState, c: Controller): HTMLElement {
  const run = o.snapshot?.run;
  const answer = o.snapshot?.tripCloseout;
  const closeout = ui.tripCloseoutReady && answer?.runId === run?.runId ? answer : undefined;
  const positions = positionSummary(closeout?.positions ?? null);
  const queue = queueIndicator(o);
  const changes = tripDeliveryStatus(closeout?.studentChanges);
  const reports = tripDeliveryStatus(closeout?.reports);
  const loading = h("p", { class: "muted" }, "Checking this trip's delivery…");
  loading.setAttribute("role", "status");
  return h(
    "main",
    { class: "page" },
    header(ui.reviewTripDelivery ? "Trip delivery details" : "End this run?", () => c.go(null)),
    message(ui),
    h(
      "div",
      { class: "card" },
      h("h2", { class: "trip-identity" }, tripCaption(run)),
      !ui.tripCloseoutReady
        ? loading
        : h("div", { class: "checks" },
          checkRow(ui.reviewTripDelivery ? "This trip's locations" : "Locations", positions.level,
            ui.reviewTripDelivery ? positions.text : closeout
              ? `${closeout.positions.positionsWaiting} waiting · ${closeout.positions.positionsRejected ?? "unknown"} refused`
              : "Waiting and refused counts unknown."),
          ui.reviewTripDelivery ? checkRow("All trips on this bus", queue.level, queue.detail) : null,
          checkRow("Student changes", changes.level, changes.detail),
          checkRow("Delay reports", reports.level, reports.detail)),
      !ui.reviewTripDelivery ? h("p", { class: "muted" }, "End saves on this bus first and waits for the school server. It does not confirm every student left the bus.") : null,
      h(
        "div",
        { class: "row" },
        ui.reviewTripDelivery
          ? button("Back to end trip", () => c.set({ reviewTripDelivery: false }), { primary: true })
          : button("End run", () => c.endRun(), { primary: true, disabled: !ui.tripCloseoutReady || ui.busy || run?.state !== "active" }),
        !ui.reviewTripDelivery ? button("Review delivery", () => c.set({ reviewTripDelivery: true }), { disabled: !ui.tripCloseoutReady }) : null,
        button("Cancel", () => c.go(null)),
      ),
    ),
  );
}

// ── D24 trip summary ────────────────────────────────────────────────

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The dashboard line after staff cancelled this bus's run, until another run starts (docs/13 D14). */
export function cancelledBanner(o: Observed): { level: string; text: string } | null {
  const e = o.snapshot?.lastEndedRun;
  if (!e || e.endedBy !== "school" || o.snapshot?.run) return null;
  return { level: "warn", text: `${cancelledText(e)} This bus stopped recording it.` };
}

function cancelledText(e: EndedRun): string {
  const at = e.cancelledAtMs ?? null;
  return at === null ? "Run cancelled by the school." : `Run cancelled by the school at ${clock(at)}.`;
}

export function summaryView(o: Observed, ui: UiState, c: Controller): HTMLElement {
  const e = o.snapshot?.lastEndedRun ?? null;
  if (!e) return h("main", { class: "page" }, header("Trip summary", () => c.go(null)), h("p", {}, "No ended run on this device."));
  return h(
    "main",
    { class: "page" },
    header("Trip summary", () => c.go(null)),
    message(ui),
    h(
      "div",
      { class: "card checks-1" },
      h("h2", { class: "trip-identity" }, tripCaption(e)),
      ...summaryChecks(e).map(([label, level, text]) => checkRow(label, level, text)),
    ),
  );
}

/** The trip summary's rows: label, level, text. */
export function summaryChecks(e: EndedRun): [string, string, string][] {
  const summary = positionSummary(e);
  const positions: [string, string, string] = ["Positions", summary.level, summary.text];
  if (e.endedBy === "school") {
    // Nothing was ended or sent from this bus: no "Completed" and no "End synced".
    const cancelled: [string, string, string] = ["Cancelled by the school", "warn", `${cancelledText(e)} Recording stopped on this bus.`];
    if (e.driverEndedAtMs === undefined) return [cancelled, positions];
    // The driver ended it here before the bus heard; keep that attempt visible.
    return [cancelled, ["Ended on this bus", "warn", `You ended it at ${clock(e.driverEndedAtMs)}, after the school had cancelled it. The school server kept the cancellation.`], positions];
  }
  const sync: [string, string] =
    e.endSync === "accepted"
      ? ["ok", "Accepted by the school server."]
      : e.endSync === "rejected"
        ? ["problem", `Rejected by the school server (${e.endError ?? "no reason given"}). Kept on this device for review.`]
        : ["warn", `Saved on this bus, awaiting confirmation. The device resends the same end until the server answers${e.endAttempts ? ` (${e.endAttempts} ${e.endAttempts === 1 ? "try" : "tries"} so far)` : ""}.`];
  return [["Completed on this device", "ok", `Ended ${clock(e.endedAtMs)}.`], ["End confirmation", ...sync], positions];
}

/** Device-wide queue totals cannot fill missing trip-specific outcomes. */
export function positionSummary(e: PositionCounts | null): { level: string; text: string } {
  if (!e) return { level: "unknown", text: "Recorded, accepted, waiting and refused totals for this trip are unknown." };
  const accounted = e.positionsAccepted !== undefined && e.positionsRejected !== undefined &&
    e.positionsRecorded === e.positionsAccepted + e.positionsWaiting + e.positionsRejected;
  const level = (e.positionsRejected ?? 0) > 0 ? "problem" : e.positionsWaiting > 0 ? "warn" : accounted ? "ok" : "unknown";
  return { level, text: positionsText(e) };
}

/** Rejected and waiting positions stay separate; omitted acceptance counts remain unknown. */
export function positionsText(e: PositionCounts): string {
  const parts = [`${e.positionsRecorded} recorded`];
  parts.push(e.positionsAccepted === undefined ? "accepted count unknown" : `${e.positionsAccepted} accepted by the school server`);
  if (e.positionsRejected === undefined) parts.push("refused count unknown");
  else if (e.positionsRejected > 0) parts.push(`${e.positionsRejected} rejected by the school server and missing from the trip history`);
  if (e.positionsWaiting > 0) parts.push(`${e.positionsWaiting} saved here, awaiting confirmation`);
  else parts.push("no locations waiting to send");
  if (e.positionsAccepted !== undefined && e.positionsRejected !== undefined && e.positionsRecorded !== e.positionsAccepted + e.positionsWaiting + e.positionsRejected) parts.push("remaining outcomes unknown");
  return `${parts.join("; ")}.`;
}
