import { tripCaption } from "./tripIdentity.js";
import { keyboard } from "./flows.js";
import { formatAge } from "./format.js";
import { qrSvg } from "./qr.js";
import type { ScreenId } from "./screens.js";
import type { Observed } from "./snapshot.js";
import {
  type AttendanceStatus,
  type CheckIn,
  actionText,
  checkInText,
  countdownText,
  type DeviceQrCode,
  displayCode,
  QR_MODES,
  type QrPurpose,
  qrMode,
  qrRemainingMs,
  qrShowable,
  type RosterAction,
  type RosterResponse,
  type RosterRow,
  rosterRows,
  filteredRoster,
  needsAttention,
  type RosterQuery,
  STATUS_WORDS,
  syncLabel,
} from "./students.js";
import { h } from "./views.js";

/**
 * D15/D16 QR codes and D17-D19 roster screens. Views only: buttons call the
 * controller, and the device service and school server decide.
 */

/** Limits from packages/contracts (validateRosterAction). */
export const SEAT_MAX = 12;
export const TEXT_MAX = 200;

export interface StudentUi {
  query: RosterQuery;
  currentStop: { stopId: string; label: string } | null;
  rosterPanel: "list" | "filters" | "search" | "undo";
  lastTap: { requestId: string; assignmentId: string; name: string; status: AttendanceStatus; at: number;
    correction?: { requestId: string; expectedCurrentCheckInId: string; status: AttendanceStatus } } | null;
  qrPurpose: QrPurpose;
  qr: DeviceQrCode | null;
  /** performance.now() when `qr` arrived. */
  qrAt: number | null;
  qrError: string | null;
  roster: RosterResponse | null;
  /** performance.now() when `roster` arrived. */
  rosterAt: number | null;
  rosterError: string | null;
  /** Queued changes the device listed even though it could not show the roster. */
  orphanActions: RosterAction[];
  assignmentId: string | null;
  field: "seat" | "note" | "reason";
  seat: string;
  note: string;
  reason: string;
  correctStatus: AttendanceStatus;
  /** The record the driver reviewed when the correction form opened (or re-reviewed after a change). */
  correctionBaseline: CheckIn | null;
  /** A full correction sent without an answer: retried exactly, never rebuilt from the form. */
  corrections: Map<string, PendingCorrection>;
  confirmRemove: boolean;
  editingStudent?: boolean;
  historyOpen?: boolean;
  message: { kind: "ok" | "problem" | "pending"; text: string } | null;
  busy: boolean;
}

export function emptyStudentUi(): StudentUi {
  return {
    query: { stopId: null, search: "", filter: "all" },
    currentStop: null,
    rosterPanel: "list",
    lastTap: null,
    qrPurpose: "trip_check_in",
    qr: null,
    qrAt: null,
    qrError: null,
    roster: null,
    rosterAt: null,
    rosterError: null,
    orphanActions: [],
    assignmentId: null,
    field: "seat",
    seat: "",
    note: "",
    reason: "",
    correctStatus: "boarded",
    correctionBaseline: null,
    corrections: new Map(),
    confirmRemove: false,
    message: null,
    busy: false,
  };
}

export interface CorrectionCommand {
  requestId: string;
  assignmentId: string;
  expectedCurrentCheckInId: string;
  status: AttendanceStatus;
  reason: string;
}

interface PendingCorrection {
  command: CorrectionCommand;
  reviewed: CheckIn;
}

export function correctionKey(runId: string, assignmentId: string): string {
  return JSON.stringify([runId, assignmentId]);
}

export function selectedCorrection(ui: StudentUi): PendingCorrection | undefined {
  if (ui.roster && ui.assignmentId) {
    return ui.corrections.get(correctionKey(ui.roster.runId, ui.assignmentId));
  }
}

export interface StudentController {
  go(screen: ScreenId | null): void;
  setStudents(patch: Partial<StudentUi>): void;
  chooseQr(purpose: QrPurpose): void;
  openStudent(assignmentId: string): void;
  record(assignmentId: string, status: AttendanceStatus): void;
  undoTap(): void;
  saveSeatNote(): void;
  correct(): void;
  reviewCorrectionTarget(): void;
  remove(): void;
}

function banner(level: "ok" | "warn" | "problem", text: string): HTMLElement {
  return h("div", { class: `banner lv-${level}`, label: text }, text);
}

function message(ui: StudentUi): HTMLElement | null {
  if (!ui.message) return null;
  const level = ui.message.kind === "ok" ? "ok" : ui.message.kind === "pending" ? "warn" : "problem";
  return banner(level, ui.message.text);
}

function header(title: string, back: () => void): HTMLElement {
  return h("div", { class: "row" }, h("button", { class: "btn back", onclick: back }, "Back"), h("h1", {}, title));
}

function button(text: string, onclick: () => void, opts: { primary?: boolean; disabled?: boolean; danger?: boolean } = {}): HTMLElement {
  const cls = opts.danger ? "btn danger" : opts.primary ? "btn primary" : "btn";
  return h("button", { class: cls, key: text, onclick, disabled: opts.disabled ?? false }, text);
}

/** A change's sync state; `what` also names the change (in the roster list). */
function syncPill(a: RosterAction, what = false): HTMLElement {
  const level = a.sync === "synced" ? "ok" : a.sync === "rejected" ? "problem" : "warn";
  return h("span", { class: `sync lv-${level}` }, what ? `${actionText(a)} · ${syncLabel(a)}` : syncLabel(a));
}

// ── D15 / D16 QR codes ──────────────────────────────────────────────

/** The QR screen. Nothing private is on it: no roster, names or notes (docs/05 §9). */
export function qrView(o: Observed, ui: StudentUi, c: StudentController, now: number, routeLabel: string | null): HTMLElement {
  const mode = qrMode(ui.qrPurpose);
  const runId = o.snapshot?.run?.state === "active" ? o.snapshot.run.runId : null;
  const code = ui.qr && ui.qr.purpose === mode.purpose ? ui.qr : null;
  const ago = ui.qrAt === null ? 0 : now - ui.qrAt;
  const showable = qrShowable(code, ago, runId);
  const scope =
    mode.purpose === "trip_check_in"
      ? tripCaption(runId ? o.snapshot?.run : null)
      : `Route: ${routeLabel ?? "Route name unavailable"}`;
  const panel = (() => {
    if (code && showable) {
      const remaining = qrRemainingMs(code, ago);
      const typed = displayCode(code.token);
      return h(
        "div",
        { class: "qr-wrap" },
        h("div", { class: "qr-box" }, qrSvg(typed, `${mode.label} QR code`)),
        h(
          "div",
          { class: "card" },
          h("span", { class: "muted" }, "Or type this code"),
          h("span", { class: "typed" }, typed),
          h("span", { class: "big countdown" }, countdownText(remaining)),
          h("p", { class: "muted" }, mode.explain),
          code.refreshFailed
            ? banner("warn", "No answer from the school server, so this code cannot be renewed. It stops working when it expires.")
            : null,
        ),
      );
    }
    const why =
      code && !showable
        ? "This code expired, so it is not shown."
        : (ui.qrError ?? "Getting a code from the school server…");
    return h(
      "div",
      { class: "card qr-blank" },
      h("h2", {}, why),
      // The device's refusal already names the fallback; otherwise say it here.
      ui.qrError !== null && !(code && !showable)
        ? null
        : mode.purpose === "trip_check_in"
        ? h("p", { class: "muted" }, "Students without a phone or a working code: record them in Show Students.")
        : h("p", { class: "muted" }, "Families can also ask school staff to add them to this route."),
    );
  })();
  return h(
    "main",
    { class: "page qr-page" },
    h(
      "div",
      { class: "row" },
      button("Back", () => c.go(null)),
      h("h1", {}, "Show QR code"),
      ...QR_MODES.filter(m => runId !== null || m.purpose === "route_enrollment").map((m) =>
        h(
          "button",
          { class: `choice${m.purpose === mode.purpose ? " selected" : ""}`, onclick: () => c.chooseQr(m.purpose), label: m.label },
          m.label,
        ),
      ),
    ),
    message(ui),
    h("div", { class: "row" }, h("h2", {}, mode.label), h("span", { class: "muted trip-identity" }, scope)),
    panel,
  );
}

// ── D17 roster ──────────────────────────────────────────────────────

function freshness(ui: StudentUi, now: number): HTMLElement | null {
  const r = ui.roster;
  if (!r) return null;
  const age = r.ageMs + (ui.rosterAt === null ? 0 : now - ui.rosterAt);
  if (r.stale) {
    return banner("warn", `${r.staleReason ?? "This roster may be out of date."} Received ${formatAge(age)}.`);
  }
  return h("p", { class: "muted" }, `Roster from the school server, received ${formatAge(age)}.`);
}

function studentLine(row: RosterRow): string {
  const parts = [row.stopLabel ? `Stop ${(row.stopSequence ?? 0) + 1}: ${row.stopLabel}` : "Not on the current roster"];
  if (row.seatLabel) parts.push(`Seat ${row.seatLabel}`);
  return parts.join(" · ");
}

/** A quick correction targets only this screen's accepted tap, for twenty seconds. */
export function undoRecord(ui: StudentUi, now: number): RosterRow | null {
  const tap = ui.lastTap;
  if (!tap || !ui.roster || (!tap.correction && now - tap.at > 20_000)) return null;
  const row = rosterRows(ui.roster).find(r => r.assignmentId === tap.assignmentId);
  const action = row?.actions.find(a => a.requestId === tap.requestId);
  return row?.onRoster && !row.attendancePending && row.removal !== "Removal pending sync"
    && action?.sync === "synced" && action.result === "accepted" && action.checkIn
    && row.checkIn?.checkInId === action.checkIn.checkInId ? row : null;
}

function rosterTools(ui: StudentUi, c: StudentController): HTMLElement {
  const back = () => c.setStudents({ rosterPanel: "list" });
  if (ui.rosterPanel === "search") return h("main", { class: "page roster-search" },
    h("div", { class: "row" }, header("Find a student", back), button("Show matches", back),
      button("Clear search", () => c.setStudents({ query: { ...ui.query, search: "" } }))),
    keyboard(ui.query.search, search => c.setStudents({ query: { ...ui.query, search } }), 100,
      "roster-search", "Student name"));
  const choose = (text: string, patch: Partial<RosterQuery>, selected: boolean) => h("button", {
    class: `choice${selected ? " selected" : ""}`, onclick: () => c.setStudents({ query: { ...ui.query, ...patch } }),
  }, text);
  const stops = [...new Map((ui.roster?.students ?? []).toSorted((a, b) => a.stopSequence - b.stopSequence)
    .map(s => [s.stopId, s])).values()];
  return h("main", { class: "page roster-filters" }, header("Find and filter students", back),
    h("div", { class: "row" }, button("Search by name", () => c.setStudents({ rosterPanel: "search" })),
      button("Clear all filters", () => c.setStudents({ query: { stopId: null, search: "", filter: "all" }, rosterPanel: "list" })),
      button("Show students", back)),
    h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, "Records"),
        ...([["all", "All records"], ["needs_record", "Needs record"], ["needs_attention", "Needs attention"]] as const)
          .map(([filter, label]) => choose(label, { filter }, ui.query.filter === filter))),
      h("div", { class: "card" }, h("h2", {}, "Assigned stop"),
        h("div", { class: "list choices" }, choose("All students", { stopId: null }, ui.query.stopId === null),
          ...stops.map(stop => choose(`Stop ${stop.stopSequence + 1}: ${stop.stopLabel}`, { stopId: stop.stopId }, ui.query.stopId === stop.stopId))))));
}

export function rosterView(ui: StudentUi, c: StudentController, now: number): HTMLElement {
  if (ui.rosterPanel === "filters" || ui.rosterPanel === "search") return rosterTools(ui, c);
  const r = ui.roster;
  const all = r ? rosterRows(r) : [];
  const rows = filteredRoster(all, ui.query);
  const undo = undoRecord(ui, now);
  if (ui.rosterPanel === "undo") {
    const tap = ui.lastTap;
    const held = tap && ui.roster ? ui.corrections.get(correctionKey(ui.roster.runId, tap.assignmentId)) : undefined;
    if (held && held.command.requestId !== tap?.correction?.requestId) {
      // Another correction for this student waits for an answer: offer that one, as it is.
      return h("main", { class: "page roster-undo" },
        header("Correct last tap", () => c.setStudents({ rosterPanel: "list" })), message(ui),
        h("div", { class: "card" }, h("h2", {}, tap?.name ?? "Last record"),
          h("p", {}, "A correction for this student is waiting for the device's answer."),
          h("p", { class: "muted" }, `It records ${STATUS_WORDS[held.command.status].toLowerCase()} with the reason “${held.command.reason}”. Open it to retry that same correction.`),
          button("Open waiting correction", () => c.undoTap(), { primary: true, disabled: ui.busy })));
    }
    const status = tap?.correction?.status ?? (tap?.status === "boarded" ? "not_boarded" : "boarded");
    return h("main", { class: "page roster-undo" },
      header("Correct last tap", () => c.setStudents({ rosterPanel: "list" })), message(ui),
      h("div", { class: "card" }, h("h2", {}, tap?.name ?? "Last record"),
        h("p", {}, `Record ${STATUS_WORDS[status].toLowerCase()} instead?`),
        h("p", { class: "muted" }, "Adds a correction with the reason “Recorded the wrong attendance”. Keeps the original and its source."),
        !undo && !tap?.correction ? h("p", {}, "The record changed or the quick correction expired. Check Details before correcting.") : null,
        button(tap?.correction ? "Retry same correction" : `Record ${STATUS_WORDS[status].toLowerCase()}`, () => c.undoTap(),
          { primary: true, disabled: ui.busy || (!undo && !tap?.correction) })));
  }
  const stopLabel = r?.students.find(s => s.stopId === ui.query.stopId)?.stopLabel ?? ui.currentStop?.label ?? "Selected stop";
  const scope = ui.query.stopId ? stopLabel : "All students";
  const filter = ui.query.filter === "all" ? "All records" : ui.query.filter === "needs_record" ? "Needs record" : "Needs attention";
  const orphan = r === null && ui.orphanActions.length > 0;
  return h("main", { class: "page roster-page" },
    h("div", { class: "row roster-heading" }, header("Students", () => c.go(null)),
      button("Find / filter", () => c.setStudents({ rosterPanel: "filters" })),
      ui.query.stopId ? button("All students", () => c.setStudents({ query: { ...ui.query, stopId: null } })) : null,
      undo || ui.lastTap?.correction ? button("Undo tap", () => c.setStudents({ rosterPanel: "undo" })) : null),
    h("div", { class: "roster-meta" },
      h("p", {}, `${scope} · ${filter}${ui.query.search ? ` · Name: ${ui.query.search}` : ""}`),
      freshness(ui, now),
      r ? h("p", { class: "muted" }, `${rows.length} matching · ${all.filter(row => row.onRoster && row.checkIn !== null).length} attendance records · ${all.filter(needsAttention).length} need attention. Records are not an onboard count.`) : null,
      ui.message ? message(ui) : ui.rosterError ? banner("problem", ui.rosterError) : null),
    r === null && !ui.rosterError ? h("p", { class: "muted" }, "Loading the roster…") : null,
    r !== null && rows.length === 0 ? h("div", { class: "card" }, h("p", {}, all.length === 0 ? "No students are assigned to this run." : "No students match these filters."),
      button("Clear all filters", () => c.setStudents({ query: { stopId: null, search: "", filter: "all" } }))) : null,
    h("div", { class: "list roster" }, ...rows.map(row => {
      const latest = row.actions[0];
      const canRecord = row.onRoster && row.checkIn === null && !row.attendancePending && row.removal !== "Removal pending sync";
      return h("div", { class: `item student${row.onRoster ? "" : " gone"}`, key: row.assignmentId },
        h("div", { class: "who" }, h("span", { class: "name" }, row.name),
          h("span", { class: "muted" }, studentLine(row)),
          h("span", {}, latest && latest.sync !== "synced" ? syncLabel(latest) : row.onRoster ? checkInText(row.checkIn) : row.removal ?? "Not on roster")),
        h("div", { class: "row" },
          canRecord ? button("Record boarding", () => c.record(row.assignmentId, "boarded"), { disabled: ui.busy }) : null,
          canRecord ? button("Not boarded", () => c.record(row.assignmentId, "not_boarded"), { disabled: ui.busy }) : null,
          button("Details", () => c.openStudent(row.assignmentId))));
    })),
    orphan ? h("div", { class: "card list" }, h("h2", {}, "Changes saved on this device"),
      ...ui.orphanActions.map(a => h("div", { class: "item" }, h("span", {}, `${a.studentDisplayName}: ${actionText(a)}`), syncPill(a)))) : null);
}

// ── D18 student detail ──────────────────────────────────────────────

function selectedRow(ui: StudentUi): RosterRow | null {
  if (!ui.roster || !ui.assignmentId) return null;
  return rosterRows(ui.roster).find((r) => r.assignmentId === ui.assignmentId) ?? null;
}

function history(row: RosterRow): HTMLElement {
  return h(
    "div",
    { class: "card list" },
    h("h2", {}, "Changes from this device"),
    ...(row.actions.length === 0
      ? [h("p", { class: "muted" }, "None.")]
      : row.actions.map((a) => h("div", { class: "item" }, h("span", {}, actionText(a)), syncPill(a)))),
  );
}

function fieldBox(label: string, value: string, active: boolean, onclick: () => void, placeholder: string): HTMLElement {
  return h(
    "button",
    { class: `field${active ? " active" : ""}`, onclick, label },
    h("span", { class: "muted" }, label),
    h("span", {}, value || placeholder),
  );
}

export function detailView(ui: StudentUi, c: StudentController, routeLabel: string | null): HTMLElement {
  const row = selectedRow(ui);
  if (!row) {
    return h("main", { class: "page" }, header("Student", () => c.go("D17")), h("p", { class: "muted" }, "This student is not on the current roster."));
  }
  if (!row.onRoster) return h("main", { class: "page" }, header(row.name, () => c.go("D17")),
    h("p", {}, "Not on the current roster. Previous changes are retained below."), history(row));
  if (ui.historyOpen) return h("main", { class: "page" },
    header("Student changes", () => c.setStudents({ historyOpen: false })), h("p", {}, row.name), history(row));
  const removalPending = row.removal === "Removal pending sync";
  const route = routeLabel ?? ui.roster?.routeVersionId ?? "this route";
  if (ui.confirmRemove) {
    return h(
      "main",
      { class: "page student-form" },
      header("Remove student?", () => c.setStudents({ confirmRemove: false, reason: "" })),
      message(ui),
      h(
        "div",
        { class: "split text-entry-layout" },
        h(
          "div",
          { class: "card confirm" },
          h("h2", {}, row.name), h("p", {}, `From ${route}`),
          h(
            "p",
            {},
            "Ends this assignment after school acceptance. Account, guardians and past attendance stay. Family access stays until accepted.",
          ),
          fieldBox("Reason (required)", ui.reason, true, () => undefined, "Type the reason"),
          h(
            "div",
            { class: "row" },
            button("Cancel", () => c.setStudents({ confirmRemove: false, reason: "" })),
            button("Confirm removal", () => c.remove(), { danger: true, disabled: ui.busy || ui.reason.trim() === "" }),
          ),
        ),
        keyboard(ui.reason, (v) => c.setStudents({ reason: v }), TEXT_MAX,
          `remove-${row.assignmentId}`, "Removal reason"),
      ),
    );
  }
  const editing = ui.field === "note" ? ui.note : ui.seat;
  const limit = ui.field === "note" ? TEXT_MAX : SEAT_MAX;
  if (!ui.editingStudent) return h("main", { class: "page roster-details" },
    h("div", { class: "row" }, header("Student details", () => c.go("D17")),
      button("Changes", () => c.setStudents({ historyOpen: true })),
      row.checkIn ? button("Correct attendance", () => c.go("D19"), { disabled: removalPending }) : null,
      button("Remove", () => c.setStudents({ confirmRemove: true, reason: "" }), { danger: true, disabled: removalPending })),
    message(ui),
    h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, row.name), h("p", {}, studentLine(row)),
        h("p", {}, checkInText(row.checkIn)),
        row.checkIn ? h("p", { class: "muted" }, `Recorded ${new Date(row.checkIn.recordedAtMs).toLocaleString()} · received by school ${new Date(row.checkIn.receivedAtMs).toLocaleString()}`) : null,
        row.removal ? h("p", {}, row.removal) : null),
      h("div", { class: "card" }, h("h2", {}, "Seat and operational note"), h("p", {}, `Seat: ${row.seatLabel ?? "not assigned"}`),
        h("p", {}, row.driverNote ?? "No note supplied."),
        button("Edit seat and note", () => c.setStudents({ editingStudent: true }), { disabled: ui.busy || removalPending }))));
  return h(
    "main",
    { class: "page student-form" },
    header("Edit seat and note", () => c.setStudents({ editingStudent: false })),
    message(ui),
    h(
      "div",
      { class: "split text-entry-layout" },
      h(
        "div",
        { class: "card" },
        h("span", { class: "editing-student-name" }, row.name),
        row.removal ? h("span", { class: "sync lv-warn" }, row.removal) : null,
        fieldBox("Seat", ui.seat, ui.field === "seat", () => c.setStudents({ field: "seat" }), "No seat"),
        fieldBox("Note for drivers", ui.note, ui.field === "note", () => c.setStudents({ field: "note" }), "No note"),
        h(
          "div",
          { class: "row" },
          button("Save seat and note", () => c.saveSeatNote(), { primary: true, disabled: ui.busy || removalPending }),
        ),
      ),
      keyboard(editing, (v) => c.setStudents(ui.field === "note" ? { note: v } : { seat: v }), limit,
        `${row.assignmentId}-${ui.field}`, ui.field === "note" ? "Edit driver note" : "Edit seat"),
    ),
  );
}

// ── D19 attendance correction ───────────────────────────────────────

export function correctionView(_o: Observed, ui: StudentUi, c: StudentController): HTMLElement {
  const row = selectedRow(ui);
  const pending = selectedCorrection(ui);
  const command = pending?.command ?? null;
  const reviewed = pending?.reviewed ?? ui.correctionBaseline;
  if (!row || (!row.checkIn && !command) || !reviewed) {
    return h(
      "main",
      { class: "page" },
      header("Correct attendance", () => c.go("D18")),
      h("p", { class: "muted" }, "There is no record to correct for this student yet."),
    );
  }
  const changed = !command && row.checkIn?.checkInId !== reviewed.checkInId;
  // Sent and not answered: the payload is frozen; only an identical retry is offered.
  const unanswered = command !== null && !ui.busy;
  return h(
    "main",
    { class: "page student-form" },
    h("div", { class: "row" }, header("Correct attendance", () => c.go("D18")), button("View changes", () => { c.setStudents({ historyOpen: true }); c.go("D18"); })),
    message(ui),
    changed
      ? banner("warn", `Changed while open. Now: ${checkInText(row.checkIn)}. Review it before saving.`)
      : null,
    h(
      "div",
      { class: "split text-entry-layout" },
      h(
        "div",
        { class: "card" },
        h("h2", {}, row.name),
        h("span", {}, `Correcting: ${checkInText(reviewed)} · ${recordedAt(reviewed.recordedAtMs)}`),
        h(
          "div",
          { class: "row" },
          ...(["boarded", "not_boarded"] as const).map((s) =>
            h("button", { class: `choice${(command?.status ?? ui.correctStatus) === s ? " selected" : ""}`, disabled: command !== null,
              onclick: () => c.setStudents({ correctStatus: s }) }, STATUS_WORDS[s]),
          ),
        ),
        command ? h("p", { class: "muted" }, `Reason: ${command.reason}`) : correctionReason(ui.reason, reason => c.setStudents({ reason })),
        changed ? null : h("p", { class: "muted" }, unanswered
          ? "No answer from the device yet. Retry sends this same correction; it cannot add a second one."
          : "Adds a correction to the record above; keeps the original."),
        changed
          ? button("Review the new record", () => c.reviewCorrectionTarget(), { primary: true, disabled: ui.busy })
          : button(unanswered ? "Retry same correction" : "Save correction", () => c.correct(),
            { primary: true, disabled: ui.busy || (!command && ui.reason.trim() === "") }),
      ),
      command ? null : keyboard(ui.reason, (v) => c.setStudents({ reason: v }), TEXT_MAX,
        `correction-${row.assignmentId}`, "Correction reason"),
    ),
  );
}

function recordedAt(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const CORRECTION_REASONS = ["Tapped the wrong student", "Recorded the wrong attendance", "Checked with the student"];
function correctionReason(reason: string, onChange: (reason: string) => void): HTMLElement {
  const select = document.createElement("select");
  select.className = "field";
  select.setAttribute("aria-label", "Common correction reason");
  for (const text of ["Other reason — type on the right", ...CORRECTION_REASONS]) {
    const option = document.createElement("option");
    option.textContent = text;
    option.value = CORRECTION_REASONS.includes(text) ? text : "";
    select.append(option);
  }
  select.value = CORRECTION_REASONS.includes(reason) ? reason : "";
  select.onchange = event => onChange((event.currentTarget as HTMLSelectElement).value);
  return h("label", {}, h("span", { class: "muted" }, "Reason (required)"), select);
}
