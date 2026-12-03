import { TripContextFilters } from "./TripContextFilters";
import { useTripHistory } from "./useTripHistory";
import { useRequestHistory } from "./useRequestHistory";
import { RequestHistoryControls } from "./RequestHistoryControls";
import { useStudentDirectory } from "./useStudentDirectory";
import {
  type CheckInRecord,
  type CheckInSource,
  type EnrollmentRequestForReview,
  type EnrollmentRelationship,
  type GuardianLinkRequestForReview,
  type GetStudentResult,
  type EnrollmentRequestsPageResult,
  type GuardianLinkRequestsPageResult,
  type ListRoutesResult,
  MAX_STUDENT_FAMILY_LABEL_LENGTH,
  MAX_STUDENT_NAME_LENGTH,
  type RecentRun,
  type RequestStatus,
  type RunAttendanceResult,
  type RunAttendanceStudent,
  type RunState,
  type StaffTripRecordContext,
  type StudentSummary,
} from "@itssb/contracts";
import { type MouseEvent, type ReactNode, createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CreatedInvitationHandoff } from "./InvitationHandoff";
import { StudentRecordEntry } from "./StudentRecordForm";
import { StudentStopChange } from "./StudentStopChange";
import type { StudentRecordCommands } from "./studentRecordCommand";
import { EnrollmentIdentityReview, SignInIdentity, accountLabel } from "./EnrollmentIdentityReview";
import { AttendanceCorrection } from "./AttendanceCorrection";
import { DIRECTION_LABEL, dateTime, runHistoryLines, runStateLabel, staffReportText } from "./format";
import { studentRecordLabel } from "./invitationIdentity";
import type { MutationOutcome, QueryState, StaffSource } from "./source";
import { Empty, Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";
import { useInvitationClock } from "./useInvitationClock";
import { IssuedInvitations } from "./InvitationLists";

/**
 * Staff pages for enrollment, guardian links, invitations, students,
 * attendance and audit (docs/09, docs/12). The server checks the staff role
 * on every call; these pages show its answers, including refusals.
 */

const DAY = 24 * 60 * 60 * 1000;

const REQUEST_LABEL: Record<RequestStatus, string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

/** The words for where an attendance record came from. Never "verified boarding". */
export const SOURCE_LABEL: Record<CheckInSource, string> = {
  student_qr_claim: "Student QR claim",
  staff_recorded: "Staff recorded",
  staff_correction: "Staff correction",
};

export function recordText(record: CheckInRecord | null): string {
  if (!record) return "Nothing recorded";
  const what = record.status === "boarded"
    ? record.source === "student_qr_claim" ? "Checked in" : "Boarding recorded"
    : "Recorded as not boarded";
  return `${what} · ${record.originalRecordedAtMs === undefined ? SOURCE_LABEL[record.source] : "Historical amendment by staff"} · ${dateTime(record.recordedAtMs)}`;
}

/** One stable request identity per attempt, so a retry after a timeout reuses it. */
function useRequestId(): [string, () => void] {
  const [id, setId] = useState(() => crypto.randomUUID());
  return [id, () => setId(crypto.randomUUID())];
}

// MARK: Steady press targets

/** Only a button press holds updates; a select or text field may never report its release. */
const PRESS_TARGET = "button";
/** A press that never produces a click (or a cancel) stops counting after this long. */
const PRESS_RELEASE_WAIT_MS = 1_000;
const PRESS_HOLD_LIMIT_MS = 5_000;

/** The part of a page a control belongs to: its nearest `data-tap-anchor` (a rider, a request or a section). */
function anchorOf(element: Element): string {
  return element.closest("[data-tap-anchor]")?.getAttribute("data-tap-anchor") ?? "page";
}

/**
 * Everything that decides what a control does: the rider, request or section
 * it belongs to (its anchor and press context), its action (its words), the
 * target or destination it names (`data-press`), whether it is enabled, and
 * the values of the fields its action uses (its `data-press-fields` scope).
 * A change to any of them drops the tap.
 */
function controlIdentity(button: Element): string {
  const scope = button.closest("[data-press-fields]");
  const fields = scope ? [...scope.querySelectorAll<HTMLInputElement>("input, select, textarea")]
    .map(field => field.type === "checkbox" || field.type === "radio" ? String(field.checked) : field.value) : [];
  return JSON.stringify([anchorOf(button), button.closest("[data-press-context]")?.getAttribute("data-press-context") ?? "",
    button.getAttribute("data-press") ?? "", button.textContent?.trim() ?? "", button.matches(":disabled"), fields]);
}

interface Press {
  /** The button pressed, or none when the press began elsewhere. */
  button: Element | null;
  identity: string;
  anchor: string;
  /** The guarded page the press began in. */
  guard: string | null;
  /** Judged not to reach its control: the page has said so, and its click must not act. */
  dropped: boolean;
}

/**
 * One pointer press at a time, page-wide, until its click is judged; whether
 * a button press is holding live data still; and each guarded page, told
 * where a dropped press landed.
 */
const press = {
  current: null as Press | null,
  holding: false,
  listeners: new Set<(holding: boolean) => void>(),
  guards: new Map<string, (anchor: string) => void>(),
};
let pressesTracked = false;

function setHolding(holding: boolean) {
  if (press.holding === holding) return;
  press.holding = holding;
  for (const listener of press.listeners) listener(holding);
}

/**
 * The rule for every path that ends or skips the hold: when a press ends, it
 * is dropped if its control is gone or changed, or the release lands anywhere
 * else. Its page then says so where the release landed (or where the control
 * was), and no click from it may act.
 */
function judgeRelease(current: Press, landing: Element | null, cancelled: boolean) {
  if (!current.button || current.dropped) return;
  const gone = !current.button.isConnected || controlIdentity(current.button) !== current.identity;
  const elsewhere = !cancelled && (landing?.closest(PRESS_TARGET) ?? null) !== current.button;
  if (!gone && !elsewhere) return;
  current.dropped = true;
  if (!current.guard) return;
  const page = document.querySelector(`[data-tap-guard="${CSS.escape(current.guard)}"]`);
  // A notice goes where it can be seen: where the release landed, else where the control was, else the page.
  const shownAt = (anchor: string | null) => anchor !== null && (anchor === "page"
    || (page?.querySelector(`[data-tap-anchor="${CSS.escape(anchor)}"]`)?.getClientRects().length ?? 0) > 0) ? anchor : null;
  press.guards.get(current.guard)?.(shownAt(landing && page?.contains(landing) ? anchorOf(landing) : null) ?? shownAt(current.anchor) ?? "page");
}

function trackPresses() {
  if (pressesTracked) return;
  pressesTracked = true;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const release = () => { clearTimeout(hold); setHolding(false); };
  document.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest(PRESS_TARGET) ?? null;
    press.current = {
      button, identity: button ? controlIdentity(button) : "", anchor: button ? anchorOf(button) : "page",
      guard: target?.closest("[data-tap-guard]")?.getAttribute("data-tap-guard") ?? null, dropped: false,
    };
    clearTimeout(expiry);
    if (!button) return;
    clearTimeout(hold);
    hold = setTimeout(release, PRESS_HOLD_LIMIT_MS);
    setHolding(true);
  }, true);
  window.addEventListener("pointerup", event => {
    if (!event.isPrimary) return;
    const current = press.current;
    // Where the pointer is now: a touch pointerup names the pressed element, not what is under the finger.
    if (current) judgeRelease(current, document.elementFromPoint(event.clientX, event.clientY), false);
    clearTimeout(expiry);
    // A press whose click never comes (dragged away, held down) stops counting soon after release.
    expiry = setTimeout(() => { if (press.current === current) press.current = null; }, PRESS_RELEASE_WAIT_MS);
    if (press.holding) { clearTimeout(hold); hold = setTimeout(release, PRESS_RELEASE_WAIT_MS); }
  }, true);
  window.addEventListener("pointercancel", () => {
    if (press.current) judgeRelease(press.current, null, true);
    press.current = null;
    release();
  }, true);
  // A pointer click (never a keyboard one) ends the hold once handled; a touch click can follow its pointerup.
  window.addEventListener("click", event => { if (event.detail !== 0 && press.holding) { clearTimeout(hold); hold = setTimeout(release, 0); } }, true);
  // Bubble phase: after a guard has judged the click. A keyboard click is no part of a pointer press.
  window.addEventListener("click", event => { if (event.detail !== 0) press.current = null; });
}

/**
 * Live data shown here waits while a pointer presses any button on the page,
 * so a pressed control cannot move; the latest answer shows once the press
 * ends. A denial, failure, loading state or new scope is never held back.
 */
export function useHeldWhilePressed<T>(latest: QueryState<T>, scope: string): QueryState<T> {
  const [held, setHeld] = useState<{ value: QueryState<T>; scope: string } | null>(null);
  // A failure, loading state, lost access or new scope ends the hold for good: once the page has
  // left the held answer, releasing the press must show the latest answer, never bring the old one back.
  const stillHeld = held !== null && held.scope === scope && latest.kind === "ready";
  if (held !== null && !stillHeld) setHeld(null);
  const shown = stillHeld ? held.value : latest;
  const onScreen = useRef({ shown, scope });
  // During commit, before any later press can read it: a press must hold exactly what is on screen.
  useLayoutEffect(() => { onScreen.current = { shown, scope }; });
  useEffect(() => {
    trackPresses();
    const listener = (holding: boolean) => {
      const { shown: value, scope: at } = onScreen.current;
      setHeld(holding && value.kind === "ready" ? { value, scope: at } : null);
    };
    press.listeners.add(listener);
    return () => { press.listeners.delete(listener); };
  }, []);
  return shown;
}

/** The part of a page (its nearest `data-tap-anchor`) where a dropped tap landed. */
export const TapDropContext = createContext<string | null>(null);

/**
 * Guards one page: a click from a press judged dropped never acts, and a
 * click that follows a press but lands on a different button is dropped too;
 * either way the part of the page where it landed says so. A click with no
 * press (keyboard or assistive technology) always goes through, and the next
 * one that does clears the notice.
 */
export function useTapGuard() {
  const guard = useId();
  const [dropped, setDropped] = useState<string | null>(null);
  useEffect(() => {
    trackPresses();
    press.guards.set(guard, setDropped);
    return () => { press.guards.delete(guard); };
  }, [guard]);
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (event.detail === 0) { if (dropped !== null) setDropped(null); return; }
    const target = event.target instanceof Element ? event.target.closest(PRESS_TARGET) : null;
    const seen = press.current;
    press.current = null;
    if (seen?.dropped || (target !== null && seen !== null && seen.button !== target)) {
      // preventDefault too: a dropped click on a submit button must not submit its form.
      if (target) { event.preventDefault(); event.stopPropagation(); }
      if (target && !seen?.dropped) setDropped(anchorOf(target));
    } else if (dropped !== null) setDropped(null);
  };
  return { guard, dropped, onClickCapture };
}

/** Says where a tap was dropped, never leaving staff to think it worked. The page-wide notice stays on screen. */
export function TapDropped({ at }: { at: string }) {
  if (useContext(TapDropContext) !== at) return null;
  const text = "That tap did nothing because the screen changed under it. Check your choice and tap again.";
  return at === "page"
    ? <p role="alert" className="card error-text" style={{ position: "sticky", top: "var(--space-sm)", zIndex: 1 }}>{text}</p>
    : <p role="alert" className="error-text">{text}</p>;
}

/**
 * What newer data holds that a held list does not show, as a sentence: the
 * wording a count or empty text adds while the list on screen is a snapshot.
 */
export function heldBack<T>(shown: readonly T[], latest: readonly T[], id: (item: T) => string, noun: [one: string, many: string]): string {
  const before = new Set(shown.map(id));
  const after = new Set(latest.map(id));
  const arrived = [...after].filter(item => !before.has(item)).length;
  const left = [...before].filter(item => !after.has(item)).length;
  const parts = [
    arrived > 0 && counted(arrived, `new ${noun[0]} is waiting`, `new ${noun[1]} are waiting`),
    left > 0 && counted(left, `${noun[0]} has left this list`, `${noun[1]} have left this list`),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("; ") : "Newer details are waiting";
}

// MARK: Review queues

/**
 * Unsent review drafts for one staff source, by request ID. They survive
 * selection changes, paging and refreshes, and are discarded when staff
 * access is lost. Identity verification is never part of a draft.
 */
function useReviewDrafts<T>(source: StaffSource, state: QueryState<unknown>) {
  const [store, setStore] = useState<{ source: StaffSource; drafts: Record<string, T> }>({ source, drafts: {} });
  const denied = state.kind === "access_unavailable";
  useEffect(() => { if (denied) setStore({ source, drafts: {} }); }, [denied, source]);
  const drafts = store.source === source ? store.drafts : {};
  return {
    get: (id: string, initial: T): T => drafts[id] ?? initial,
    update: (id: string, initial: T, patch: Partial<T>) => setStore(previous => {
      const current = previous.source === source ? previous.drafts : {};
      return { source, drafts: { ...current, [id]: { ...(current[id] ?? initial), ...patch } } };
    }),
  };
}

interface QueueEntry<R> { id: string; label: string; summary: string; pending: boolean; request: R }

interface QueuePanel {
  /** This request left the list while selected: show what happened, never decision controls. */
  departed: boolean;
  /** A press holds this request as shown while a newer version of it is waiting. */
  newer: boolean;
  verified: boolean;
  setVerified: (value: boolean) => void;
}

/** Requests whose newest version differs from the one a held list shows. */
function changedWhileHeld<T>(shown: QueryState<{ requests: T[] }>, latest: QueryState<{ requests: T[] }>, id: (item: T) => string): ReadonlySet<string> {
  if (shown === latest || shown.kind !== "ready" || latest.kind !== "ready") return new Set();
  const before = new Map(shown.value.requests.map(item => [id(item), JSON.stringify(item)]));
  return new Set(latest.value.requests.filter(item => before.has(id(item)) && before.get(id(item)) !== JSON.stringify(item)).map(id));
}

/** The next waiting request at or after `start`, wrapping, other than `skip`. */
function nextWaiting<R>(entries: QueueEntry<R>[], start: number, skip: string | null): QueueEntry<R> | null {
  for (let step = 0; step < entries.length; step++) {
    const entry = entries[(start + step) % entries.length]!;
    if (entry.pending && entry.id !== skip) return entry;
  }
  return null;
}

/**
 * A compact list of one page's requests with one selected review detail.
 * Every request's panel stays mounted (hidden unless selected), so its draft
 * and its own decision outcome stay attached while staff switch requests.
 * Verification belongs to one request at a time and is cleared on every
 * selection change. A selected request that leaves the list keeps its panel,
 * says so, and nothing else is selected automatically.
 */
function ReviewQueue<R>({ label, entries, waitingMayContinue, waiting, changed, panel }: {
  label: string;
  entries: QueueEntry<R>[];
  /** The server has older pages of waiting requests. */
  waitingMayContinue: boolean;
  /** While a press holds this page as shown: what newer data is waiting. */
  waiting: string | null;
  /** Requests on this page with a newer version waiting while held. */
  changed: ReadonlySet<string>;
  panel: (entry: QueueEntry<R>, state: QueuePanel) => ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(() => (entries.find(e => e.pending) ?? entries[0])?.id ?? null);
  const [verifiedId, setVerifiedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const lastSeen = useRef<{ entry: QueueEntry<R>; index: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const id = useId();
  // Choosing a request moves focus to its detail as soon as it shows, before any later key press.
  useEffect(() => { if (focusRequest > 0) detail.current?.focus(); }, [focusRequest]);
  const index = entries.findIndex(e => e.id === selectedId);
  if (index >= 0) lastSeen.current = { entry: entries[index]!, index };
  const departed = index < 0 && selectedId !== null && lastSeen.current?.entry.id === selectedId ? lastSeen.current : null;
  const selected = index >= 0 ? entries[index]! : departed?.entry ?? null;
  const next = nextWaiting(entries, index >= 0 ? index + 1 : departed?.index ?? 0, selectedId);
  const waitingCount = entries.filter(e => e.pending).length;
  const shown = waiting ? " when this list was shown" : "";
  if (entries.length === 0 && !departed) return <Empty text={waiting ? `No matching requests${shown}. ${waiting}.` : "No matching requests."} />;
  const select = (entryId: string) => {
    setSelectedId(entryId);
    setVerifiedId(null);
    setFocusRequest(n => n + 1);
  };
  const panels = departed ? [...entries, departed.entry] : entries;
  return (
    <div className="stack">
      <p role="status">
        <strong>{counted(waitingCount, "request", "requests")} waiting for review on this page{shown}.</strong>
        {waiting && ` ${waiting}.`}
        {waitingMayContinue && " More are waiting on older pages."}
      </p>
      <div className="staff-inventory">
        <div className="stack staff-inventory-list" ref={list} tabIndex={-1} aria-label={`${label} list`} data-tap-anchor="queue-list">
          <TapDropped at="queue-list" />
          {entries.length === 0 ? <Empty text={`No other requests on this page${shown}.`} /> : (
            <ul className="staff-inventory-options" aria-label={label}>
              {entries.map(entry => <li key={entry.id}>
                <button type="button" aria-pressed={entry.id === selectedId} aria-controls={`${id}-detail`} data-press={entry.id} onClick={() => select(entry.id)}>
                  <strong>{entry.label}</strong><span className="muted small">{entry.summary}</span>
                </button>
              </li>)}
            </ul>
          )}
        </div>
        <section id={`${id}-detail`} ref={detail} className="stack staff-inventory-detail" tabIndex={-1}
          aria-label={selected ? `Selected: ${selected.label}` : `Selected request`} data-tap-anchor="queue-detail">
          <div className="row">
            <button type="button" className="btn staff-inventory-back" onClick={() => list.current?.focus()}>Back to request list</button>
            <button type="button" className="btn" disabled={!next} data-press={next?.id ?? ""} onClick={() => next && select(next.id)}>Next waiting request</button>
          </div>
          <TapDropped at="queue-detail" />
          {!next && <p className="muted small">{waiting ? `No other request on this page was waiting${shown}.` : "No other request on this page is waiting."}{waitingMayContinue && " Use Older requests to continue."}</p>}
          {!selected && <p>No request is selected. Choose one from the list.</p>}
          {panels.map(entry => <div key={entry.id} className="staff-inventory-panel stack" hidden={entry.id !== selectedId} data-tap-anchor={`request:${entry.id}`} data-press-fields>
            <TapDropped at={`request:${entry.id}`} />
            {panel(entry, {
              departed: entry === departed?.entry,
              newer: changed.has(entry.id),
              verified: verifiedId === entry.id,
              setVerified: value => setVerifiedId(value && entry.id === selectedId ? entry.id : null),
            })}
          </div>)}
        </section>
      </div>
    </div>
  );
}

/** What staff see when the request they selected is no longer in this list. */
function LeftQueue({ name, busy, outcome }: { name: string; busy: boolean; outcome: MutationOutcome | null }) {
  return <div className="stack" style={{ gap: "var(--space-xs)" }}>
    <p role="status">{busy ? `Waiting for the server to answer your decision for ${name}.`
      : outcome?.kind === "done" ? `${name}'s request left this list after your decision.`
        : `${name}'s request is no longer on this page. Another reviewer may have decided it, or newer requests moved it to an older page.`}</p>
    <p className="muted small">Nothing else was selected. Choose a request from the list, or use Next waiting request.</p>
  </div>;
}

/** The page of requests a held snapshot belongs to. */
function historyScope(history: { page: number; filters: object }): string {
  return JSON.stringify([history.page, history.filters]);
}

/** What decides the history controls' effects: the page, the applied filters and where Older requests leads. */
function historyPressContext(history: { page: number; filters: object; state: QueryState<{ nextCursor: string | null }> }): string {
  return JSON.stringify([history.page, history.filters, history.state.kind === "ready" ? history.state.value.nextCursor : null]);
}

// MARK: Enrollment requests

interface EnrollmentDraft {
  stopId: string;
  relationship: EnrollmentRelationship | "";
  recordChoice: "new" | "existing" | "";
  selectedStudent: StudentSummary | null;
  reason: string;
}

function enrollmentDraft(r: EnrollmentRequestForReview): EnrollmentDraft {
  return { stopId: r.requestedStopId ?? "", relationship: r.relationship ?? "", recordChoice: "", selectedStudent: null, reason: "" };
}

export function EnrollmentPage({ source }: { source: StaffSource }) {
  const history = useRequestHistory<Ready<EnrollmentRequestsPageResult>>(source, "enrollment:pageRequests");
  const drafts = useReviewDrafts<EnrollmentDraft>(source, history.state);
  const shown = useHeldWhilePressed(history.state, historyScope(history));
  const waiting = shown !== history.state && shown.kind === "ready" && history.state.kind === "ready"
    ? heldBack(shown.value.requests, history.state.value.requests, r => r.enrollmentRequestId, ["request", "requests"]) : null;
  const changed = changedWhileHeld(shown, history.state, r => r.enrollmentRequestId);
  const tap = useTapGuard();
  return (
    <TapDropContext.Provider value={tap.dropped}>
    <section className="card stack" onClickCapture={tap.onClickCapture} data-tap-guard={tap.guard}>
      <h1>Enrollment requests</h1>
      <TapDropped at="page" />
      <p className="muted small">
        Families ask to join a route with the student's name and address. Nobody can track a bus until you approve.
        Addresses are private: they appear only here.
      </p>
      <div className="stack" data-tap-anchor="history" data-press-context={historyPressContext(history)} data-press-fields>
        <RequestHistoryControls history={history} source={source} enrollment />
      </div>
      <TapDropped at="history" />
      <Loaded state={shown}>
        {({ requests, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {requests.length} requests on this page{waiting && " when this list was shown"} · {nextCursor ? "Older requests available." : "End of matching history."} This is not a total count.</p>
          <ReviewQueue key={historyScope(history)} label="Enrollment requests on this page" waiting={waiting} changed={changed}
            waitingMayContinue={history.filters.status === "pending" && nextCursor !== null}
            entries={requests.map(r => ({ id: r.enrollmentRequestId, label: r.studentName, pending: r.status === "pending", request: r,
              summary: `${REQUEST_LABEL[r.status]} · ${r.routeLabel} · ${DIRECTION_LABEL[r.direction]} · submitted ${dateTime(r.submittedAtMs)}` }))}
            panel={({ id, request }, state) => <EnrollmentRequestCard source={source} request={request} {...state}
              draft={drafts.get(id, enrollmentDraft(request))} onDraft={patch => drafts.update(id, enrollmentDraft(request), patch)} />} />
        </>}
      </Loaded>
    </section>
    </TapDropContext.Provider>
  );
}

function EnrollmentRequestCard({ source, request: r, draft, onDraft, departed, newer, verified, setVerified }: QueuePanel & {
  source: StaffSource; request: EnrollmentRequestForReview; draft: EnrollmentDraft; onDraft: (patch: Partial<EnrollmentDraft>) => void;
}) {
  const { busy, outcome, run } = useMutation(source);
  const { stopId, reason, relationship, recordChoice, selectedStudent } = draft;
  const canApprove = r.eligibleStops.some(s => s.stopId === stopId) && relationship && verified && (recordChoice === "new" || (recordChoice === "existing" && selectedStudent));
  const approve = () => {
    const stop = r.eligibleStops.find((s) => s.stopId === stopId);
    if (!stop || !canApprove || !relationship) return;
    const child = recordChoice === "existing" ? selectedStudent!.displayName : r.studentName;
    if (window.confirm(`Approve ${relationship === "guardian" ? "guardian access" : "the student's own account"} for ${child} on ${r.routeLabel} at ${stop.label}? ${recordChoice === "new" ? "This creates a separate school child record." : `This uses the school record you selected: ${studentRecordLabel(selectedStudent!.studentId)}.`}`)) {
      void run("enrollment:approve", { enrollmentRequestId: r.enrollmentRequestId, stopId, relationship,
        ...(recordChoice === "existing" ? { existingStudentId: selectedStudent!.studentId } : {}) }, "Approved. The verified relationship can now track this route.");
    }
  };
  if (departed) return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <h2>{r.studentName}</h2>
      <LeftQueue name={r.studentName} busy={busy} outcome={outcome} />
      <Outcome outcome={outcome} />
    </article>
  );
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>{r.studentName}</h2>
        <span className="badge">{REQUEST_LABEL[r.status]}</span>
      </div>
      <p className="muted small">
        {r.routeLabel} · {DIRECTION_LABEL[r.direction]} · submitted {dateTime(r.submittedAtMs)}
      </p>
      <dl className="stack flush" style={{ gap: "var(--space-xs)" }}>
        <div>
          <dt className="muted small">Address (private)</dt>
          <dd className="flush">{r.address}</dd>
        </div>
        <div>
          <dt className="muted small">Requested stop</dt>
          <dd className="flush">{r.requestedStopLabel ?? (newer ? "None fit when this list was shown; newer details are waiting" : "None fit — needs your choice")}</dd>
        </div>
        {r.note && (
          <div>
            <dt className="muted small">Note from the family</dt>
            <dd className="flush">{r.note}</dd>
          </div>
        )}
      </dl>
      {r.status === "pending" ? (
        <>
          <EnrollmentIdentityReview source={source} request={r} relationship={relationship} recordChoice={recordChoice}
            selectedStudent={selectedStudent} verified={verified} disabled={busy}
            onRelationship={(value) => { onDraft({ relationship: value }); setVerified(false); }}
            onRecordChoice={(value) => { onDraft({ recordChoice: value, selectedStudent: null }); setVerified(false); }}
            onStudent={(value) => { onDraft({ selectedStudent: value }); setVerified(false); }} onVerified={setVerified} />
          <label>
            Approve at stop
            <select aria-label="Approve at stop" value={stopId} onChange={(e) => { onDraft({ stopId: e.target.value }); setVerified(false); }}>
              <option value="">Choose an approved stop…</option>
              {r.eligibleStops.map((s) => (
                <option key={s.stopId} value={s.stopId}>
                  {s.sequence + 1}. {s.label}
                </option>
              ))}
            </select>
          </label>
          {r.eligibleStops.length === 0 && <p className="muted small">{newer
            ? "This route had no approved stops when this list was shown; newer details are waiting."
            : "This route has no approved stops, so it can't be approved yet."}</p>}
          <button type="button" className="btn btn-primary" disabled={busy || !stopId || !canApprove} data-press={selectedStudent?.studentId ?? ""} onClick={approve}>
            Approve
          </button>
          <label>
            Reason for rejecting (shown to the family)
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => onDraft({ reason: e.target.value })} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            onClick={() => void run("enrollment:reject", { enrollmentRequestId: r.enrollmentRequestId, reason }, "Rejected. The family sees your reason.")}
          >
            Reject with this reason
          </button>
        </>
      ) : (
        <p className="muted small">
          {REQUEST_LABEL[r.status]}
          {` · ${r.approvedRelationship === "guardian" ? "Guardian access" : r.approvedRelationship === "student" ? "Student's own account" : "Relationship not recorded"}`}
          {r.reviewerName && ` by ${r.reviewerName}`} · {dateTime(r.decidedAtMs)}
          {r.decisionReason && ` · ${r.decisionReason}`}
        </p>
      )}
      <Outcome outcome={outcome} />
    </article>
  );
}

// MARK: Guardian link requests

export function GuardianLinksPage({ source }: { source: StaffSource }) {
  const history = useRequestHistory<Ready<GuardianLinkRequestsPageResult>>(source, "guardianLinks:pageRequests");
  const drafts = useReviewDrafts<{ reason: string }>(source, history.state);
  const shown = useHeldWhilePressed(history.state, historyScope(history));
  const waiting = shown !== history.state && shown.kind === "ready" && history.state.kind === "ready"
    ? heldBack(shown.value.requests, history.state.value.requests, r => r.linkRequestId, ["request", "requests"]) : null;
  const changed = changedWhileHeld(shown, history.state, r => r.linkRequestId);
  const tap = useTapGuard();
  return (
    <TapDropContext.Provider value={tap.dropped}>
    <section className="card stack" onClickCapture={tap.onClickCapture} data-tap-guard={tap.guard}>
      <h1>Guardian link requests</h1>
      <TapDropped at="page" />
      <p className="muted small">
        A guardian redeems a single-use invitation you issued for one student. Check the sign-in, the child's school
        record and the relationship against school records before approving. Approval gives that sign-in, not the typed
        name, access to this child. Knowing a student's name is never enough.
      </p>
      <div className="stack" data-tap-anchor="history" data-press-context={historyPressContext(history)} data-press-fields>
        <RequestHistoryControls history={history} source={source} />
      </div>
      <TapDropped at="history" />
      <Loaded state={shown}>
        {({ requests, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {requests.length} requests on this page{waiting && " when this list was shown"} · {nextCursor ? "Older requests available." : "End of matching history."} This is not a total count.</p>
          <ReviewQueue key={historyScope(history)} label="Guardian link requests on this page" waiting={waiting} changed={changed}
            waitingMayContinue={history.filters.status === "pending" && nextCursor !== null}
            entries={requests.map(r => ({ id: r.linkRequestId, label: r.studentDisplayName, pending: r.status === "pending", request: r,
              // Only what is needed to choose: the sign-in and its email stay in the selected detail.
              summary: `${REQUEST_LABEL[r.status]} · submitted ${dateTime(r.submittedAtMs)}` }))}
            panel={({ id, request }, state) => <LinkRequestCard source={source} request={request} {...state}
              reason={drafts.get(id, { reason: "" }).reason} onReason={reason => drafts.update(id, { reason: "" }, { reason })} />} />
        </>}
      </Loaded>
    </section>
    </TapDropContext.Provider>
  );
}

function LinkRequestCard({ source, request: r, reason, onReason, departed, verified, setVerified }: QueuePanel & {
  source: StaffSource; request: GuardianLinkRequestForReview; reason: string; onReason: (reason: string) => void;
}) {
  const { busy, outcome, run } = useMutation(source);
  const account = accountLabel(r.applicantAccount);
  // Without a verified email staff cannot tell this account from another one.
  const evidence = Boolean(r.applicantAccount?.verifiedEmail);
  if (departed) return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <h2>Guardian access <span className="muted">for {r.studentDisplayName}</span></h2>
      <LeftQueue name={r.studentDisplayName} busy={busy} outcome={outcome} />
      <Outcome outcome={outcome} />
    </article>
  );
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>
          Guardian access <span className="muted">for {r.studentDisplayName}</span>
        </h2>
        <span className="badge">{REQUEST_LABEL[r.status]}</span>
      </div>
      <p className="muted small">Submitted {dateTime(r.submittedAtMs)}</p>
      {r.status === "pending" ? (
        <>
          <fieldset disabled={busy} className="stack flush" style={{ minWidth: 0 }}>
            <legend>Verify account and child</legend>
            <SignInIdentity account={r.applicantAccount} statedName={r.guardianName} />
            <p>
              School child record: {r.studentDisplayName}{" "}
              <a href={`#/staff/students/${encodeURIComponent(r.studentId)}`}>Review this child's school record</a>
            </p>
            {evidence ? <label className="choice">
              <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
              <span>I verified this sign-in, the child's school record, and this relationship against school records.</span>
            </label> : <p className="error">No verified sign-in email was recorded for this request, so this account can't be told apart from another.
              Reject it with a reason and issue a new guardian code.</p>}
            <p className="muted small">Approval links this sign-in to this child only. The typed name is never checked by the system.</p>
          </fieldset>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !verified || !evidence}
            onClick={() => {
              if (window.confirm(`Give ${account} guardian access to ${r.studentDisplayName}? This sign-in will see this student's bus.`)) {
                void run("guardianLinks:approve", { linkRequestId: r.linkRequestId, identityVerified: true }, "Linked. The verified sign-in can now see this student's bus.");
              }
            }}
          >
            Approve link
          </button>
          <label>
            Reason for rejecting
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => onReason(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            onClick={() => void run("guardianLinks:reject", { linkRequestId: r.linkRequestId, reason }, "Rejected.")}
          >
            Reject with this reason
          </button>
        </>
      ) : (
        <>
          <SignInIdentity account={r.applicantAccount} statedName={r.guardianName} />
          <p className="muted small">
            {REQUEST_LABEL[r.status]}
            {r.reviewerName && ` by ${r.reviewerName}`} · {dateTime(r.decidedAtMs)}
            {r.decisionReason && ` · ${r.decisionReason}`}
          </p>
        </>
      )}
      <Outcome outcome={outcome} />
    </article>
  );
}

// MARK: Invitations

export function InvitationsPage({ source }: { source: StaffSource }) {
  const clock = useInvitationClock(source);
  const routes = useStaffQuery<Ready<ListRoutesResult>>(source, "routes:list");
  const { busy, outcome, last, act } = useMutation(source);
  const [routeId, setRouteId] = useState("");
  const [issuedFor, setIssuedFor] = useState("");
  const [days, setDays] = useState("7");
  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="new-invite">
        <h1 id="new-invite">Route invitation</h1>
        <p className="muted small">
          One code for a route. Families who use it can ask to join; you still approve each request. Drivers can also show
          one on the bus.
        </p>
        <Loaded state={routes.state}>
          {({ routes: list }) => (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const route = list.find(r => r.routeId === routeId);
                setIssuedFor(route ? `${route.label} · ${DIRECTION_LABEL[route.direction]}` : "the selected route");
                void act("enrollment:createRouteInvitation", { routeId, ttlMs: Number(days) * DAY }, "Invitation created.");
              }}
            >
              <label>
                Route
                <select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
                  <option value="">Choose a route…</option>
                  {list
                    .filter((r) => r.currentVersion)
                    .map((r) => (
                      <option key={r.routeId} value={r.routeId}>
                        {r.label} · {DIRECTION_LABEL[r.direction]}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Valid for
                <select value={days} onChange={(e) => setDays(e.target.value)}>
                  <option value="1">1 day</option>
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                </select>
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy || !routeId}>
                Create invitation
              </button>
            </form>
          )}
        </Loaded>
        <CreatedInvitationHandoff raw={last} purpose="route_enrollment" scope={issuedFor} />
        <Outcome outcome={outcome} />
      </section>
      <section className="card stack">
        <h2>Issued invitations</h2>
        {!clock.checking && !clock.confirmed && <button type="button" className="btn" onClick={clock.refresh}>Refresh expiry</button>}
        <IssuedInvitations source={source} clock={clock} />
      </section>
    </div>
  );
}

// MARK: Students

export function StudentsPage({ source, commands }: { source: StaffSource; commands: StudentRecordCommands }) {
  const directory = useStudentDirectory(source);
  const { state } = directory;
  const [search, setSearch] = useState("");
  return (
    <section className="card stack">
      <h1>Students</h1>
      <StudentRecordEntry source={source} commands={commands} />
      <form className="row" onSubmit={event => { event.preventDefault(); directory.find(search); }}>
        <label className="stack small">Student name
          <input value={search} onChange={event => setSearch(event.target.value)} minLength={2} maxLength={MAX_STUDENT_NAME_LENGTH} />
        </label>
        <button className="btn" type="submit">Search students</button>
        <button className="btn" type="button" onClick={() => { setSearch(""); directory.find(""); }}>All students</button>
      </form>
      <p className="muted small">Search the whole directory by name. Unfiltered pages show the newest records first; search results use name relevance.</p>
      <nav className="row" aria-label="Student directory pages">
        <button className="btn" disabled={directory.page === 1} onClick={directory.previous}>Previous page</button>
        <button className="btn" disabled={state.kind !== "ready" || state.value.nextCursor === null} onClick={directory.next}>Next page</button>
        {directory.page > 1 && <button className="btn" onClick={directory.first}>First page</button>}
      </nav>
      {state.kind === "ready" && <p className="muted small" role="status">Page {directory.page} · {state.value.students.length} {state.value.students.length === 1 ? "record" : "records"} on this page · {state.value.nextCursor ? "More available" : "End of results"}</p>}
      <p className="muted small">
        Removing a student from a route ends only that assignment. Their account, other routes, guardians and attendance
        history stay.
      </p>
      <Loaded state={state}>
        {({ students }) =>
          students.length === 0 ? (
            <Empty text={directory.search ? "No matching students. Try another name or choose All students." : "No students yet. Add a school record or approve a student enrollment request."} />
          ) : (
            <div className="stack">
              {students.map((s) => (
                <StudentCard key={s.studentId} source={source} student={s} commands={commands} />
              ))}
            </div>
          )
        }
      </Loaded>
    </section>
  );
}

export function StudentPage({ source, commands, studentId }: { source: StaffSource; commands: StudentRecordCommands; studentId: string }) {
  const { state } = useStaffQuery<Ready<GetStudentResult>>(source, "students:get", { studentId });
  return <section className="card stack">
    <h1>Student record</h1>
    <a className="btn" href="#/staff/students">All students</a>
    <Loaded state={state}>{({ student }) => <StudentCard key={student.studentId} source={source} student={student} commands={commands} />}</Loaded>
  </section>;
}

function StudentCard({ source, student: s, commands }: { source: StaffSource; student: StudentSummary; commands: StudentRecordCommands }) {
  const invite = useMutation(source);
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>{s.displayName}</h2>
        <a className="small" href={`#/staff/audit/students/${encodeURIComponent(s.studentId)}`}>Student record actions</a>
        <span className="muted small">{s.hasOwnAccount ? "Has own account" : "No phone account"}</span>
      </div>
      {/* The same reference invitation lists show, so staff can tell same-name records apart. */}
      <p className="muted small flush">{studentRecordLabel(s.studentId)}</p>
      <StudentFamilyLabel source={source} student={s} />
      <h3 className="small">Routes</h3>
      {s.assignments.length === 0 ? (
        <Empty text="Not on any route." />
      ) : (
        s.assignments.map((a) => <AssignmentRow key={a.assignmentId} source={source} studentName={s.displayName} assignment={a} commands={commands} />)
      )}
      <StudentRecordEntry source={source} commands={commands} student={s} />
      <h3 className="small">Guardians</h3>
      {s.guardians.length === 0 ? (
        <Empty text="No linked guardians." />
      ) : (
        s.guardians.map((g) => <GuardianRow key={g.guardianLinkId} source={source} guardian={g} studentName={s.displayName} />)
      )}
      <button
        type="button"
        className="btn"
        disabled={invite.busy}
        onClick={() => void invite.act("guardianLinks:createInvitation", { studentId: s.studentId, ttlMs: 7 * DAY }, "Guardian invitation created.")}
      >
        Create guardian invitation
      </button>
      <CreatedInvitationHandoff raw={invite.last} purpose="guardian_link" scope={s.displayName} />
      <Outcome outcome={invite.outcome} />
    </article>
  );
}

function StudentFamilyLabel({ source, student }: { source: StaffSource; student: StudentSummary }) {
  const { busy, outcome, run } = useMutation(source);
  const savedLabel = student.familyLabel ?? "";
  const revision = student.familyLabelRevision ?? 0;
  return (
    <details>
      <summary>Family display label{savedLabel && ` · ${savedLabel}`}</summary>
      <form key={revision} className="stack" onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run("students:setFamilyLabel", {
          studentId: student.studentId,
          expectedFamilyLabelRevision: revision,
          familyLabel: String(fields.get("familyLabel") ?? ""),
        }, "Family display label saved.");
      }}>
        <p className="muted small">Use a label the family recognizes to distinguish students with the same name.
          The student and approved guardians can see it. Leave it blank to remove it.</p>
        <label>Family display label
          <input name="familyLabel" defaultValue={savedLabel} maxLength={MAX_STUDENT_FAMILY_LABEL_LENGTH} disabled={busy} />
        </label>
        <button className="btn" type="submit" disabled={busy}>Save family display label</button>
      </form>
      <Outcome outcome={outcome} />
    </details>
  );
}

function AssignmentRow({
  source,
  studentName,
  assignment: a,
  commands,
}: {
  source: StaffSource;
  studentName: string;
  assignment: StudentSummary["assignments"][number];
  commands: StudentRecordCommands;
}) {
  const { busy, outcome, run } = useMutation(source);
  const [requestId] = useRequestId();
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }}>
      <p className="flush">
        {a.routeLabel}
        {a.direction && ` · ${DIRECTION_LABEL[a.direction]}`} · {a.stopLabel}{" "}
        {a.status === "revoked" && <span className="badge">Removed</span>}
      </p>
      <a className="small" href={`#/staff/audit/assignments/${encodeURIComponent(a.assignmentId)}`}>Assignment actions</a>
      <StudentStopChange source={source} commands={commands} studentName={studentName} assignment={a} />
      {a.status === "approved" && !open && (
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Remove from this route…
        </button>
      )}
      {a.status === "approved" && open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const message = `Remove ${studentName} from ${a.routeLabel}? They stop seeing this route. Their account, guardians and history stay.`;
            if (window.confirm(message)) {
              void run("routes:removeAssignment", { requestId, assignmentId: a.assignmentId, reason }, "Removed from this route.");
            }
          }}
        >
          <label>
            Reason (required)
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !reason.trim()}>
            Remove {studentName} from {a.routeLabel}
          </button>
        </form>
      )}
      <Outcome outcome={outcome} />
    </div>
  );
}

function GuardianRow({
  source,
  guardian: g,
  studentName,
}: {
  source: StaffSource;
  guardian: StudentSummary["guardians"][number];
  studentName: string;
}) {
  const { busy, outcome, run } = useMutation(source);
  const [reason, setReason] = useState("");
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }}>
      <p className="flush">
        {g.guardianName} {g.status === "revoked" && <span className="badge">Link removed</span>}
      </p>
      {g.status === "approved" && (
        <div className="row">
          <label style={{ flex: "1 1 12rem" }}>
            Reason to remove link
            <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            style={{ alignSelf: "flex-end" }}
            onClick={() => {
              if (window.confirm(`Remove ${g.guardianName}'s link to ${studentName}? They stop seeing this student's bus.`)) {
                void run("guardianLinks:revoke", { guardianLinkId: g.guardianLinkId, reason }, "Link removed.");
              }
            }}
          >
            Remove link
          </button>
        </div>
      )}
      <Outcome outcome={outcome} />
    </div>
  );
}

// MARK: Attendance

export function AttendancePage({ source }: { source: StaffSource }) {
  const history = useTripHistory(source);
  const { state } = history;
  return (
    <section className="card stack">
      <h1>Attendance</h1>
      <p className="muted small">
        A check-in records a student's QR claim or a staff action. It does not prove a child boarded.
      </p>
      <form className="row" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const from = String(data.get("from") ?? "");
        const through = String(data.get("through") ?? "");
        const end = event.currentTarget.elements.namedItem("through") as HTMLInputElement;
        end.setCustomValidity(from && through && from > through ? "Choose an end date on or after the start date." : "");
        if (end.reportValidity()) history.changeDates(from, through);
      }} onReset={event => {
        const end = event.currentTarget.elements.namedItem("through") as HTMLInputElement;
        end.setCustomValidity("");
        history.changeDates("", "");
      }}>
        <label>From school date<input type="date" name="from" onInput={event => {
          const end = event.currentTarget.form?.elements.namedItem("through") as HTMLInputElement | null;
          end?.setCustomValidity("");
        }} /></label>
        <label>Through school date<input type="date" name="through" onInput={event => event.currentTarget.setCustomValidity("")} /></label>
        <button className="btn" type="submit">Find trips</button>
        <button className="btn" type="reset">Clear dates</button>
      </form>
      <p className="muted small">
        {history.dates.from && `From ${history.dates.from}. `}{history.dates.through && `Through ${history.dates.through}. `}
        {history.order === "service" || history.dates.from || history.dates.through
          ? "Trips without a recorded school date are excluded. Clear dates and choose Server receipt to see them."
          : "Newest server receipts first. School dates and start times are shown separately."}
      </p>
      <div className="row">
        <label>Order
          <select value={history.order} onChange={event => history.changeOrder(event.target.value === "service" ? "service" : "receipt")}>
            <option value="receipt">Server receipt</option>
            <option value="service">School service date</option>
          </select>
        </label>
        <label>
          Trip state
          <select aria-label="Trip state" value={history.filter} onChange={e => history.setFilter(e.target.value as RecentRun["state"] | "")}>
            <option value="">All states</option>
            <option value="scheduled">Scheduled</option>
            <option value="active">Running</option>
            <option value="completed">Finished</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
      </div>
      {state.kind !== "access_unavailable" && (
        <TripContextFilters source={source} scope={history.scope} onChoose={history.changeScope} />
      )}
      {state.kind !== "access_unavailable" && history.scope.student && <label>
        Student record
        <select aria-label="Student record" value={history.recordContext} onChange={e => history.changeRecordContext(e.target.value as StaffTripRecordContext | "")}>
          <option value="">Saved roster or attendance record</option>
          <option value="recorded_boarded">Boarding recorded</option>
          <option value="recorded_not_boarded">Recorded as not boarded</option>
          <option value="no_record">On saved roster, no record</option>
        </select>
      </label>}
      <p className="muted small">Start and receipt times use this device’s time zone.</p>
      <div className="row" aria-label="Trip history pages">
        <button type="button" className="btn" disabled={history.page === 1} onClick={history.first}>Newest trips</button>
        <button type="button" className="btn" disabled={history.page === 1} onClick={history.previous}>Newer trips</button>
        <button type="button" className="btn" disabled={state.kind !== "ready" || !state.value.nextCursor} onClick={history.next}>Older trips</button>
      </div>
      <Loaded state={state}>
        {({ runs, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {runs.length} trips on this page · {nextCursor ? "Older trips available." : "End of matching history."} This is not a total count.</p>
          {runs.length === 0 ? (
            <Empty text={nextCursor ? "No matches on this page. Older trips are available." : "No matching trips."} />
          ) : (
            <table className="responsive-table attendance-history">
              <thead>
                <tr>
                  <th>Trip</th>
                  <th>State</th>
                  <th>School date</th>
                  <th>Started</th>
                  <th>Server receipt</th>
                  {history.scope.student && <th>Selected student</th>}
                  <th>Recorded boarded</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.runId}>
                    <td data-label="Trip">
                      <div>
                        <a href={`#/staff/attendance/${encodeURIComponent(r.runId)}`}>{r.routeLabel}</a>
                        {r.direction && <div className="muted small">{DIRECTION_LABEL[r.direction]}</div>}
                        <div className="muted small">
                          {r.busLabelAtAcceptance === undefined ? "Bus at acceptance unrecorded" : r.busLabelAtAcceptance ?? "Bus unnamed at acceptance"}
                          {r.busLabelAtAcceptance === undefined && r.busLabel && ` · Current device bus: ${r.busLabel}`}
                        </div>
                      </div>
                    </td>
                    <td data-label="State">
                      <span className="badge">{r.state === "active" ? "Running" : r.state === "completed" ? "Finished" : r.state}</span>
                    </td>
                    <td data-label="School date">{r.serviceDate ?? "Not recorded"}</td>
                    <td data-label="Started">{r.startCapturedAtMs === undefined ? "Start time unrecorded" : dateTime(r.startCapturedAtMs)}</td>
                    <td data-label="Server receipt">{dateTime(r.receivedAtMs ?? null)}</td>
                    {history.scope.student && <td data-label="Selected student">
                      <div>
                        <div className="small muted">{r.studentAttendance?.roster
                          ? `${r.studentAttendance.roster.studentDisplayName} · ${r.studentAttendance.roster.stopLabel}`
                          : "No saved roster entry"}</div>
                        {recordText(r.studentAttendance?.checkIn ?? null)}
                      </div>
                    </td>}
                    <td data-label="Recorded boarded">
                      {r.expectedRosterAvailable === true
                        ? `${r.boardedCount} of ${r.assignedCount}`
                        : `${r.boardedCount} recorded · expected count unavailable`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>}
      </Loaded>
    </section>
  );
}

/**
 * A trip page with nobody to list. While a press holds it and newer records
 * wait, it says it describes the page as shown and how many records wait.
 */
function emptyTripText(run: Ready<RunAttendanceResult>, waiting: readonly RunAttendanceStudent[]): string {
  const records = waiting.reduce((total, s) => total + Math.max(s.history.length, s.current ? 1 : 0), 0);
  const known = run.expectedRosterAvailable === true;
  if (records === 0) return known ? "No riders were expected when this trip started." : "No attendance records for this trip.";
  const pending = `${counted(records, "record is", "records are")} waiting.`;
  return known ? `No riders were expected when this trip started, and none were listed when this list was shown. ${pending}`
    : `No attendance records when this list was shown. ${pending}`;
}

/** The riders a trip page lists: the captured roster, or, without one, only students with records. */
function rosterOf(run: Ready<RunAttendanceResult>): RunAttendanceStudent[] {
  return run.expectedRosterAvailable === true
    ? run.students
    : run.students.filter((student) => student.current !== null || student.history.length > 0);
}

export function RunAttendancePage({ source, runId }: { source: StaffSource; runId: string }) {
  const { state } = useStaffQuery<Ready<RunAttendanceResult>>(source, "checkIns:runAttendance", { runId });
  const shown = useHeldWhilePressed(state, runId);
  const tap = useTapGuard();
  return (
    <TapDropContext.Provider value={tap.dropped}>
    <div className="stack" onClickCapture={tap.onClickCapture} data-tap-guard={tap.guard}>
      <a href="#/staff/attendance" className="small">
        ← Attendance
      </a>
      <TapDropped at="page" />
      <Loaded state={shown}>
        {(run) => {
          const students = rosterOf(run);
          return (
            <section className="card stack">
              <h1>{run.routeLabel}</h1>
              <a className="small" href={`#/staff/audit/runs/${encodeURIComponent(runId)}`}>Trip actions</a>
              <p className="muted small">
                {runStateLabel(run.runState)} · {run.startCapturedAtMs === undefined
                  ? "Start time unrecorded"
                  : `Started ${dateTime(run.startCapturedAtMs)}`}
                {run.startedAtMs !== null && ` · Server accepted start ${dateTime(run.startedAtMs)}`}
              </p>
              {run.reports && run.reports.length > 0 && (
                <div className="stack">
                  <h2>Driver reports</h2>
                  {run.reports.map((r) => (
                    <p key={r.reportId} className="small">
                      {staffReportText(r)}
                    </p>
                  ))}
                </div>
              )}
              {run.history && run.history.length > 0 && (
                <div className="stack">
                  <h2>Run history</h2>
                  <ol className="stack small" style={{ margin: 0, paddingLeft: "var(--space-xl)" }}>
                    {runHistoryLines(run.history, run.startCapturedAtMs === undefined ? run.startedAtMs : null).map((line, i) => (
                      <li key={i}>
                        <span className="muted">{dateTime(line.atMs)}</span> · {line.text}
                        {line.link && (
                          <div>
                            <a href={`#/staff/attendance/${encodeURIComponent(line.link.runId)}`}>{line.link.label}</a>
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                  {run.historyTruncated && (
                    <p className="muted small">Some roster removals during this run may not be listed here. Use paged Audit history, filtered to assignment records and their server receipt dates, to review older removals.</p>
                  )}
                </div>
              )}
              {run.expectedRosterAvailable !== true && (
                <p className="muted small">Expected roster unavailable. Only recorded attendance is shown; historical membership is unknown.</p>
              )}
              {students.length === 0 ? (
                <Empty text={emptyTripText(run, shown !== state && state.kind === "ready" && state.value.runId === run.runId ? rosterOf(state.value) : [])} />
              ) : (
                <RunRoster key={run.runId} source={source} run={run} students={students}
                  held={shown !== state && state.kind === "ready" && state.value.runId === run.runId}
                  latest={state.kind === "ready" && state.value.runId === run.runId ? rosterOf(state.value) : students} />
              )}
            </section>
          );
        }}
      </Loaded>
    </div>
    </TapDropContext.Provider>
  );
}

export type RecordFilter = "" | "none" | "boarded" | "not_boarded";
export interface RosterFilters { name: string; stop: string; record: RecordFilter }
const NO_ROSTER_FILTERS: RosterFilters = { name: "", stop: "", record: "" };

/** Case- and accent-insensitive text for matching typed names. */
function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** "1 rider", "2 riders". */
function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function filtering(f: RosterFilters): boolean {
  return f.name.trim() !== "" || f.stop !== "" || f.record !== "";
}

/** Whether a rider matches the roster filters, using only what the loaded roster says. */
export function rosterMatches(s: RunAttendanceStudent, f: RosterFilters): boolean {
  const record = s.current === null ? "none" : s.current.status;
  return (!f.name.trim() || folded(s.studentDisplayName).includes(folded(f.name.trim())))
    && (!f.stop || s.stopLabel === f.stop) && (!f.record || f.record === record);
}

/**
 * Identities a rider row keeps between live updates: a first record changes
 * its row key, and a same-child reapproval changes its assignment.
 */
function rowIds(s: RunAttendanceStudent): string[] {
  return s.history[0] ? [s.assignmentId, s.history[0].checkInId] : [s.assignmentId];
}

/** Counts of the loaded roster's current records; never an onboard headcount. */
export function rosterCounts(students: readonly RunAttendanceStudent[]) {
  const counts = { riders: students.length, boarded: 0, notBoarded: 0, nothing: 0 };
  for (const s of students) {
    if (!s.current) counts.nothing++;
    else if (s.current.status === "boarded") counts.boarded++;
    else counts.notBoarded++;
  }
  return counts;
}

function withKey(set: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> {
  if (set.has(key) === present) return set;
  const next = new Set(set);
  if (present) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * The trip's riders with name, stop and record filters. Filters choose rows
 * when they change; live updates then edit those rows in place without adding
 * or removing any, so nothing moves under a pointer. A row whose correction
 * opens stays in view, even outside the filters, until the filters change
 * after that correction has closed.
 */
function RunRoster({ source, run, students, latest, held }: {
  source: StaffSource; run: Ready<RunAttendanceResult>; students: RunAttendanceStudent[];
  /** The newest loaded roster, even while a press holds the one on screen. */
  latest: RunAttendanceStudent[];
  /** The roster on screen is a snapshot held for a press, and newer records are waiting. */
  held: boolean;
}) {
  const known = run.expectedRosterAvailable === true;
  const [filters, setFilters] = useState(NO_ROSTER_FILTERS);
  const [matched, setMatched] = useState<ReadonlySet<string> | null>(null);
  const [openCorrections, setOpenCorrections] = useState<ReadonlySet<string>>(() => new Set());
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  // A filter button that disappears or disables itself hands keyboard focus to the result line.
  const [focusResult, setFocusResult] = useState(0);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (focusResult > 0) result.current?.focus(); }, [focusResult]);
  const stops = [...new Set(students.map(s => s.stopLabel))].toSorted((a, b) => a.localeCompare(b));
  const apply = (next: RosterFilters) => {
    setFilters(next);
    // Matches come from the newest roster, so a rider who matched during the press is included.
    setMatched(filtering(next) ? new Set(latest.filter(s => rosterMatches(s, next)).flatMap(rowIds)) : null);
    setKept(openCorrections);
  };
  const correcting = (key: string, isOpen: boolean) => {
    setOpenCorrections(previous => withKey(previous, key, isOpen));
    if (isOpen) setKept(previous => withKey(previous, key, true));
  };
  const rows = students.map(s => {
    const key = JSON.stringify([run.runId, s.history[0]?.checkInId ?? s.assignmentId]);
    const inMatches = matched === null || rowIds(s).some(id => matched.has(id));
    return { s, key, inMatches, visible: inMatches || kept.has(key) };
  });
  const showing = rows.filter(r => r.visible).length;
  // What changed after the filters chose these rows: riders now matching but not shown, and shown ones that no longer match.
  const nowMatching = matched === null ? 0 : rows.filter(r => !r.visible && rosterMatches(r.s, filters)).length;
  const noLongerMatching = matched === null ? 0 : rows.filter(r => r.inMatches && !rosterMatches(r.s, filters)).length;
  const changed = nowMatching + noLongerMatching > 0;
  const counts = rosterCounts(students);
  const [one, many] = known ? ["rider", "riders"] : ["student", "students"];
  // While a press holds this snapshot: what the newest roster would change about the riders shown.
  const visibleIds = new Set(rows.filter(r => r.visible).flatMap(r => rowIds(r.s)));
  const shownRecord = new Map(students.flatMap(s => rowIds(s).map(id => [id, s.current?.checkInId ?? null] as const)));
  const isShown = (s: RunAttendanceStudent) => rowIds(s).some(id => visibleIds.has(id));
  const waiting = !held ? [] : [
    counted(latest.filter(s => !isShown(s) && (matched === null || rosterMatches(s, filters))).length,
      matched === null ? `more ${one} is waiting` : `more ${one} matches now`, matched === null ? `more ${many} are waiting` : `more ${many} match now`),
    matched === null ? "" : counted(latest.filter(s => isShown(s) && rowIds(s).some(id => matched.has(id)) && !rosterMatches(s, filters)).length,
      `shown ${one} no longer matches`, `shown ${many} no longer match`),
    counted(latest.filter(s => isShown(s) && rowIds(s).some(id => shownRecord.has(id) && shownRecord.get(id) !== (s.current?.checkInId ?? null))).length,
      `shown ${one} has a newer record`, `shown ${many} have newer records`),
  ].filter(part => part !== "" && !part.startsWith("0 "));
  const waitingText = held ? waiting.join("; ") || "newer records are waiting" : "";
  // A held row whose newest version has another record or more history says so in its own texts.
  const latestRow = new Map(latest.flatMap(s => rowIds(s).map(id => [id, s] as const)));
  const newerFor = (s: RunAttendanceStudent) => {
    const newest = held ? rowIds(s).map(id => latestRow.get(id)).find(Boolean) : undefined;
    return newest !== undefined && ((newest.current?.checkInId ?? null) !== (s.current?.checkInId ?? null) || newest.history.length !== s.history.length);
  };
  // Every count and empty text describes the list as shown whenever it is a snapshot.
  const asShown = held || changed ? " when this list was shown" : "";
  return <>
    <div className="row" style={{ alignItems: "flex-end" }} data-tap-anchor="roster-tools" data-press-fields>
      <label>Find a rider by name
        <input type="search" value={filters.name} maxLength={MAX_STUDENT_NAME_LENGTH} autoComplete="off"
          onChange={e => apply({ ...filters, name: e.target.value })} />
      </label>
      <label>Assigned stop
        <select aria-label="Assigned stop" value={filters.stop} onChange={e => apply({ ...filters, stop: e.target.value })}>
          <option value="">All stops</option>
          {stops.map(stop => <option key={stop} value={stop}>{stop}</option>)}
        </select>
      </label>
      <label>Attendance record
        <select aria-label="Attendance record" value={filters.record} onChange={e => apply({ ...filters, record: e.target.value as RecordFilter })}>
          <option value="">All records</option>
          {known && <option value="none">Nothing recorded</option>}
          <option value="boarded">Recorded boarded</option>
          <option value="not_boarded">Recorded not boarded</option>
        </select>
      </label>
      <button type="button" className="btn" disabled={!filtering(filters)} onClick={() => { apply(NO_ROSTER_FILTERS); setFocusResult(n => n + 1); }}>Clear filters</button>
    </div>
    <TapDropped at="roster-tools" />
    <p className="small">
      {held ? `When shown: ${counted(counts.riders, one, many)}${known ? "" : " with records"}`
        : known ? `Loaded roster: ${counted(counts.riders, one, many)}` : `Recorded attendance only: ${counted(counts.riders, one, many)} with records`}
      {` · ${counts.boarded} recorded boarded · ${counts.notBoarded} recorded not boarded`}
      {known && ` · ${counts.nothing} nothing recorded`}. Records are reports, not a headcount.
    </p>
    <p ref={result} tabIndex={-1} className="muted small" role="status">
      {matched === null ? counts.riders === 1 ? `Showing the only ${one}` : `Showing all ${counts.riders} ${many}`
        : `Showing ${showing} of ${counted(counts.riders, one, many)}`}{asShown}{waitingText && `; ${waitingText}`}.
    </p>
    {/* The button comes first, so its wording can change while held without moving it. */}
    {changed && <div className="row" data-tap-anchor="roster-changes">
      <button type="button" className="btn" data-press={JSON.stringify(filters)} onClick={() => { apply(filters); setFocusResult(n => n + 1); }}>Show current matches</button>
      <p className="small">Records changed since: {[
        nowMatching > 0 && `${counted(nowMatching, `more ${one} matches`, `more ${many} match`)} now`,
        noLongerMatching > 0 && counted(noLongerMatching, `shown ${one} no longer matches`, `shown ${many} no longer match`),
      ].filter(Boolean).join("; ")}{held && ", when this list was shown"}.</p>
    </div>}
    <TapDropped at="roster-changes" />
    {/* A held view describes what it showed; it never claims absence while newer records wait. */}
    {showing === 0 && <p>{asShown ? `No ${many} matched${asShown}.` : `No ${many} match these filters.`}{waitingText && ` ${waitingText.charAt(0).toUpperCase()}${waitingText.slice(1)}.`} Clear filters to see the whole roster.</p>}
    {rows.map(({ s, key, inMatches, visible }) => <div key={key} hidden={!visible} data-tap-anchor={key} data-press-context={s.assignmentId} data-press-fields>
      <AttendanceRow source={source} runId={run.runId} runState={run.runState} student={s} anchor={key} newerWaiting={newerFor(s)}
        keptForCorrection={visible && !inMatches} onCorrection={open => correcting(key, open)} />
    </div>)}
  </>;
}

function AttendanceRow({
  source,
  runId,
  runState,
  student: s,
  keptForCorrection = false,
  onCorrection,
  anchor = "",
  newerWaiting = false,
}: {
  source: StaffSource;
  runId: string;
  runState: RunState;
  student: RunAttendanceStudent;
  /** Shown outside the filters only because of its correction. */
  keptForCorrection?: boolean;
  onCorrection?: (open: boolean) => void;
  /** Where this row says a tap on it was dropped. */
  anchor?: string;
  /** A press holds this row as shown while a newer record for it is waiting. */
  newerWaiting?: boolean;
}) {
  const { busy, outcome, run } = useMutation(source);
  const record = (status: "boarded" | "not_boarded") =>
    void run("checkIns:staffRecord", { runId, assignmentId: s.assignmentId, status }, "Recorded as a staff action.");
  return (
    <article className="card stack" style={{ gap: "var(--space-xs)" }}>
      <div className="row spread">
        <h2>{s.studentDisplayName}</h2>
        <span className="muted small">
          {s.stopLabel}
          {s.seatLabel && ` · seat ${s.seatLabel}`}
        </span>
      </div>
      {anchor && <TapDropped at={anchor} />}
      {keptForCorrection && <p className="muted small">Kept in view for its correction; it does not match the filters.</p>}
      <p className="status flush">
        <span className={`dot tone-${s.current ? (s.current.status === "boarded" ? "fresh" : "aging") : "unknown"}`} aria-hidden />
        <span>{recordText(s.current)}{newerWaiting && ", when this list was shown; a newer record is waiting"}</span>
      </p>
      {s.driverNote && <p className="muted small">Driver note: {s.driverNote}</p>}
      {s.history.length > 0 && (
        <details>
          <summary className="small">History ({s.history.length}){newerWaiting && " when this list was shown"}</summary>
          <ol className="small" style={{ margin: 0, paddingLeft: "var(--space-xl)" }}>
            {s.history.map((h) => (
              <li key={h.checkInId}>
                {recordText(h)}
                {h.recordedByName && ` · by ${h.recordedByName}`}
                {h.reason && ` · ${h.reason}`}
              </li>
            ))}
          </ol>
        </details>
      )}
      {runState === "active" && !s.current && (
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={() => record("boarded")}>
            Record boarded
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => record("not_boarded")}>
            Record not boarded
          </button>
        </div>
      )}
      {s.current && <AttendanceCorrection source={source} runId={runId} assignmentId={s.amendmentAssignmentId ?? s.assignmentId} studentName={s.studentDisplayName} current={s.current} runState={runState} onOpenChange={onCorrection} />}
      <Outcome outcome={outcome} />
    </article>
  );
}

export { AuditPage } from "./AuditPage";
