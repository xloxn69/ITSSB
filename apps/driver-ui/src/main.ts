import { ShiftFlow } from "./shifts.js";
import { DraftLibrary } from "./draftLibrary.js";
import { clearLiveMap, mountLiveMap, type LiveMapResponse, type MapObservation } from "./liveMap.js";
import { ApiError, api, currentSession, fetchSession, fetchSnapshot, noAnswer, refreshExpiredLockout, RequestIds, sessionLockout } from "./api.js";
import {
  afterShiftAnswered,
  afterShiftCounts,
  cancelledBanner,
  awaitingView,
  type Controller,
  editStopsView,
  endConfirmView,
  libraryView,
  newRecordingView,
  recordingView,
  reviewView,
  parkedControl,
  SENT_STATES,
  shiftEndingLine,
  shiftEndingNotice,
  preflightView,
  summaryView,
  type EndCounts,
  type UiState,
  unlockView,
} from "./flows.js";
import {
  type ActionId, homePlan, type HomePlan, type HomeTask, lastTripNeedsReview, parked as parkedNow, STUDENT_SCREENS, type ScreenId, selectScreen, unlockSubmitAllowed,
} from "./screens.js";
import type { DeviceSnapshot, DraftSummary, Observed } from "./snapshot.js";
import { correctionKey, correctionView, detailView, emptyStudentUi, qrView, rosterView, selectedCorrection, undoRecord, type StudentController, type StudentUi } from "./studentViews.js";
import { type AttendanceStatus, type QrPurpose, type RosterAction, rosterRows, studentChangeLines, syncLabel } from "./students.js";
import { emptyReportUi, reportLines, reportView, type ReportController, type StopController, type StopResponse, stopView } from "./stopViews.js";
import { emptyPreparation, preparationExpired, preparationView, type PreparationController } from "./preparation.js";
import { css } from "./styles.js";
import { clearPages, paginateLists } from "./pagination.js";
import { guardPressTargets, reconcile } from "./render.js";
import { dashboardView, noticesView, diagnosticsView, drivingView, type Nav, offlineView, startupView, statusBar, navigation } from "./views.js";

/**
 * Driver touchscreen shell (docs/05). The device service owns run state,
 * the driver session, motion, and drafts; this page shows its latest
 * snapshot and sends commands. A reload fetches a fresh snapshot and lands on
 * whatever screen that state allows.
 */

const POLL_MS = 1_000;
const DETAIL_SCREENS: ReadonlySet<ScreenId> = new Set(["D08", "D09", "D10", "D11"]);
/** Screens that show review status; it is re-read from the school server while open. */
const REVIEW_SCREENS: ReadonlySet<ScreenId> = new Set(["D06", "D11"]);

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

let snapshot: DeviceSnapshot | null = null;
let receivedAt: number | null = null; // performance.now() when `snapshot` arrived
let pollFailed = false;
let requested: ScreenId | null = null;
let showingNotices = false;
let shown: ScreenId = "D01";
let closeoutVisit = 0;
const ids = new RequestIds();
/**
 * An end after the shift that this screen sent but got no answer for (the
 * device may still be waiting on the school or the connection): the trip's end
 * counts then, and the message shown. A poll that shows that attempt's outcome
 * (an answer, or a refusal before sending) clears it.
 */
let endWatch: { runId: string; since: EndCounts; message: UiState["message"] } | null = null;

const library = new DraftLibrary(() => render());

const shiftFlow = new ShiftFlow(render);
const ui: UiState = {
  draftId: null,
  detail: null,
  detailAt: null,
  detailError: null,
  detailLoading: false,
  library: library.state,
  pinDriverId: null,
  pin: "",
  name: "",
  direction: "to_school",
  renameStopId: null,
  confirmRemoveStopId: null,
  message: null,
  busy: false,
  routeVersionId: null,
  endingRunId: null,
  reviewTripDelivery: false,
  tripCloseoutReady: false,
};

/** QR codes and the roster (D15-D19). Cleared on lock: a locked screen keeps no roster. */
let sui = emptyStudentUi();
/**
 * Unanswered corrections, per driver. A lock or a new screen state never drops
 * one, so the same driver can only retry it exactly; another driver gets their
 * own. Requests, record IDs and the typed reason only, never shown while locked.
 */
const correctionsByDriver = new Map<string, StudentUi["corrections"]>();
function studentUiFor(data: DeviceSnapshot | null): StudentUi {
  const fresh = emptyStudentUi();
  const driverId = data?.session?.unlocked ? data.session.driverId : undefined;
  if (driverId) {
    const held = correctionsByDriver.get(driverId) ?? fresh.corrections;
    correctionsByDriver.set(driverId, held);
    fresh.corrections = held;
  }
  return fresh;
}
/** Transfer only this accepted start's confirmation into its new run context. */
let startNotice: { runId: string; driverContext: string; message: NonNullable<typeof sui.message> } | null = null;
let driverContextRevision = 0;
function driverContext(data: DeviceSnapshot | null): string {
  return JSON.stringify([data?.process.bootId, data?.session?.unlocked,
    data?.session?.driverId, data?.session?.driverName]);
}
const PREPARATION_PAGE_SCOPE = "home:D25";
let preparation = emptyPreparation();
let preparationGeneration = 0;
let preparationExpiry: ReturnType<typeof setTimeout> | undefined;
/** D14: where the parked bus is, from the device (its own fix and the run's stops). */
let stop: StopResponse | null = null;
let stopAt: number | null = null;
let stopError: string | null = null;
/** D20: the report being chosen. Its sync state comes from the snapshot. */
let rep = emptyReportUi();
let live: MapObservation = { data: null, receivedAt: 0, error: null };
let mapLoading = false;
let mapGeneration = 0;
let mapContext = "";
let lastMapTry = -Infinity;
let qrLoading = false;
let qrLastTry = -Infinity;
const QR_RETRY_MS = 5_000;

function withoutTripIdentity<T extends { tripIdentity?: unknown }>(trip: T): T {
  const result = { ...trip };
  delete result.tripIdentity;
  return result;
}

function observed(): Observed {
  return {
    snapshot: live.denied && snapshot ? {
      ...snapshot,
      run: snapshot.run && withoutTripIdentity(snapshot.run),
      ...(snapshot.lastEndedRun ? { lastEndedRun: withoutTripIdentity(snapshot.lastEndedRun) } : {}),
    } : snapshot,
    elapsedMs: receivedAt === null ? null : performance.now() - receivedAt,
    pollFailed,
  };
}

/** Device clock "now", advanced locally between snapshots. */
function deviceNowMs(o: Observed): number {
  return (o.snapshot?.generatedAtMs ?? Date.now()) + (o.elapsedMs ?? 0);
}

let detailRequest: { id: string; boot: string | undefined; promise: Promise<void> } | null = null;

function refreshDetail(): Promise<void> {
  const id = ui.draftId ?? snapshot?.recording?.draftId ?? null;
  if (!id) return Promise.resolve();
  const boot = snapshot?.process.bootId;
  if (detailRequest?.id === id && detailRequest.boot === boot) return detailRequest.promise;
  ui.draftId = id;
  ui.detailLoading = true;
  const request = { id, boot, promise: Promise.resolve() };
  detailRequest = request;
  const current = () => detailRequest === request && ui.draftId === id && snapshot?.process.bootId === boot;
  request.promise = (async () => {
    try {
      const detail = await api.draft(id);
      if (!current()) return;
      ui.detail = detail;
      ui.detailAt = performance.now();
      ui.detailError = null;
    } catch (err) {
      if (!current()) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        ui.detail = null;
        ui.detailAt = null;
      }
      ui.detailError = err instanceof ApiError && err.status === 404 ? "This draft is no longer on this device."
        : err instanceof ApiError && [401, 403].includes(err.status) ? "Driver access is unavailable. Unlock again to read this draft."
        : "The device could not load this draft. Try again.";
    } finally {
      if (detailRequest === request) {
        detailRequest = null;
        ui.detailLoading = false;
      }
    }
  })();
  return request.promise;
}

async function refreshDrafts(): Promise<void> {
  await library.reload();
}

/**
 * Asks the device to re-read review status from the school server (the
 * device rate-limits it). Quiet unless the driver asked: the stored status
 * keeps its own "checked N ago", so a failed check never reads as current.
 */
async function refreshReview(asked = false): Promise<void> {
  try {
    const r = await api.reviewStatus();
    if (shown === "D06") await refreshDrafts();
    if (ui.draftId) await refreshDetail();
    if (asked) ui.message = r.problem ? { kind: "problem", text: `Couldn't check now: ${r.problem}` } : null;
  } catch (err) {
    if (asked) ui.message = { kind: "problem", text: err instanceof ApiError ? err.message : "Could not check the review status." };
  }
}

/**
 * Runs one command. `action` names the logical action for requestId reuse:
 * after a timeout, the next tap resends the same id; after any answer, the
 * next tap is new.
 */
async function run(action: string | null, fn: () => Promise<unknown>, done?: string): Promise<boolean> {
  if (ui.busy) return false;
  ui.busy = true;
  ui.message = action ? { kind: "pending", text: "Saving on this device…" } : null;
  render();
  try {
    await fn();
    if (action) ids.answered(action);
    const msg: UiState["message"] = done ? { kind: "ok", text: done } : null;
    ui.message = msg;
    // A confirmation is news, not state: clear it so it never reads as current later.
    if (msg) {
      setTimeout(() => {
        if (ui.message === msg) {
          ui.message = null;
          render();
        }
      }, 5_000);
    }
    return true;
  } catch (err) {
    if (action && !noAnswer(err)) ids.answered(action);
    ui.message = {
      kind: "problem",
      text: err instanceof ApiError ? err.message : "No answer from the device. Tap again to retry the same action.",
    };
    return false;
  } finally {
    ui.busy = false;
    void poll();
  }
}

const ctl: Controller & Nav = {
  go(screen) {
    showingNotices = false;
    requested = screen;
    ui.message = null;
    ui.renameStopId = null;
    ui.confirmRemoveStopId = null;
    if (screen !== "D04") ui.endingRunId = null;
    if (screen === "D26") void shiftFlow.refresh();
    if (screen === "D04") {
      ui.pin = "";
      void fetchSession().then(render, render);
    }
    if (screen === "D06") {
      void refreshDrafts()
        .then(render)
        .then(() => refreshReview())
        .then(render);
    }
    if (screen === "D11") void refreshReview().then(render);
    if (screen === "D07") ui.name = "";
    if (screen === "D25") {
      const routes = currentSession()?.routes ?? [];
      if (!routes.some(r => r.routeVersionId === ui.routeVersionId)) ui.routeVersionId = routes[0]?.routeVersionId ?? null;
      void loadPreparation();
    }
    if (screen !== null && DETAIL_SCREENS.has(screen)) void refreshDetail().then(render);
    render();
  },
  filterDrafts(filter) { void library.filter(filter); },
  pageDrafts(next) { void library.page(next); },
  refreshDrafts() { void refreshDrafts(); },
  archiveDraft(draft) {
    const archived = !draft.archived;
    void run(null, () => api.archiveDraft(draft.draftId, archived), archived ? "Archived on this bus. The original is retained." : "Restored to saved routes.")
      .then(async ok => { if (ok) await refreshDrafts(); render(); });
  },
  action(id: ActionId) {
    if (id === "showQr") {
      sctl.chooseQr("trip_check_in");
      this.go("D16");
      return;
    }
    if (id === "showStudents") {
      sui.rosterPanel = "list";
      this.go("D17");
      void loadRoster().then(render);
      return;
    }
    if (id === "startRoute") {
      const routes = currentSession()?.routes ?? [];
      ui.routeVersionId = snapshot?.runStart?.routeVersionId ?? (routes.length === 1 ? (routes[0]?.routeVersionId ?? null) : ui.routeVersionId);
      void fetchSession().then(render, render);
      this.go("D12");
      return;
    }
    if (id === "recordRoute") {
      const rec = snapshot?.recording;
      if (rec) this.openDraft(rec);
      else this.go("D06");
    }
  },
  set(patch) {
    Object.assign(ui, patch);
    render();
  },
  unlock() {
    const driverId = ui.pinDriverId;
    const pin = ui.pin;
    ui.pin = ""; // never keep the PIN around after one attempt
    if (!driverId) return;
    const lockout = sessionLockout();
    if (lockout.remainingS > 0 || lockout.checking) { render(); return; }
    if (!unlockSubmitAllowed(observed())) {
      ctl.go(null); // the stop is no longer current: back to the driving view, PIN dropped
      return;
    }
    void run(null, () => api.unlock(driverId, pin)).then(async (ok) => {
      await fetchSession().catch(() => null);
      if (ok) ctl.go(null);
      else render();
    });
  },
  lock() {
    preparationGeneration++;
    preparation = emptyPreparation();
    clearTimeout(preparationExpiry);
    closeoutVisit++;
    ui.tripCloseoutReady = false;
    ui.reviewTripDelivery = false;
    driverContextRevision++;
    startNotice = null;
    sui = emptyStudentUi();
    stop = null;
    mapGeneration++; live = { data: null, receivedAt: 0, error: null }; clearLiveMap();
    void run(null, () => api.lock()).then(() => ctl.go(null));
  },
  confirmParked() {
    void run(null, () => api.confirmParked(), "Parked confirmed.").then((ok) => {
      // Parked during the run: show the stop the bus is near (D14).
      if (ok && snapshot?.run?.state === "active" && snapshot.session?.unlocked) openStop();
    });
  },
  openDraft(d: DraftSummary) {
    ui.draftId = d.draftId;
    ui.detail = null;
    ui.detailAt = null;
    ui.detailError = null;
    this.go(d.status === "recording" ? "D08" : SENT_STATES.has(d.submission) ? "D11" : "D10");
  },
  submitDraft() {
    const id = ui.draftId;
    if (!id) return;
    // Saved on the device first; "submitted" only once the school server accepts it.
    void run("submitDraft", () => api.submitDraft(id, ids.for("submitDraft")), "Saved on this device. Sending to the school server for review.").then(
      async () => {
        await refreshDetail();
        render();
      },
    );
  },
  reviseDraft() {
    const id = ui.draftId;
    const driver = currentSession()?.driver;
    if (!id || !driver) return;
    const action = `revise:${driver.driverId}:${id}`;
    // A later access/motion refusal cannot settle an earlier unanswered copy.
    void run(null, async () => {
      const d = await api.reviseDraft(id, ids.for(action));
      ids.answered(action);
      if (ui.draftId === id && snapshot?.session?.unlocked && currentSession()?.driver === driver) {
        ctl.openDraft(d);
      }
    });
  },
  refreshReview() {
    if (ui.busy) return;
    ui.busy = true;
    render();
    void refreshReview(true).finally(() => {
      ui.busy = false;
      render();
    });
  },
  refreshDetail() {
    void refreshDetail().then(render);
    render();
  },
  startRecording() {
    const name = ui.name.trim();
    void run("startRecording", async () => {
      const d = await api.startRecording(ids.for("startRecording"), name, ui.direction);
      ui.draftId = d.draftId;
    }, "Recording started. Points save on this device.").then((ok) => {
      if (ok) ctl.go("D08");
    });
  },
  markStop() {
    const id = ui.draftId;
    if (!id) return;
    void run("markStop", () => api.markStop(id, ids.for("markStop")), "Stop saved on this device.").then(refreshDetail).then(render);
  },
  finish() {
    const id = ui.draftId;
    if (!id) return;
    void run(null, () => api.finish(id), "Draft saved on this device. Not submitted.").then(async (ok) => {
      if (ok) {
        await refreshDetail();
        requested = "D10";
      }
      render();
    });
  },
  renameStop(stopId) {
    const id = ui.draftId;
    if (!id) return;
    const name = ui.name.trim();
    void run(null, () => api.renameStop(id, stopId, name), "Name saved on this device.").then(async (ok) => {
      if (ok) {
        if (ui.draftId === id && ui.renameStopId === stopId) ui.renameStopId = null;
        await refreshDetail();
      }
      render();
    });
  },
  moveStop(stopId, position) {
    const id = ui.draftId;
    if (!id) return;
    void run(null, () => api.moveStop(id, stopId, position)).then(refreshDetail).then(render);
  },
  startRun() {
    const route = ui.routeVersionId;
    if (!route) return;
    const origin = driverContext(snapshot);
    const revision = driverContextRevision, generation = mapGeneration, previousRun = snapshot?.run?.runId;
    let acceptedRun: string | undefined;
    const current = () => driverContext(snapshot) === origin && driverContextRevision === revision
      && ((snapshot?.run?.runId === previousRun && mapGeneration === generation)
        || (acceptedRun !== undefined && snapshot?.run?.runId === acceptedRun));
    void run("startRun", async () => {
      const r = await api.startRun(ids.for("startRun"), route);
      acceptedRun = r.runId ?? undefined;
      if (r.status === "accepted" && r.runId && current()) {
        const message = { kind: r.rosterPrepared ? "ok" as const : "problem" as const,
          text: r.message ?? "Trip started. Roster availability is not confirmed." };
        startNotice = { runId: r.runId, driverContext: origin, message };
        sui.message = message;
      }
      if (r.status !== "accepted") {
        // No answer: keep this requestId; the device keeps the pending request too.
        throw new ApiError(503, "SERVER_NO_ANSWER", r.message ?? "No answer from the school server.");
      }
    }).then((ok) => {
      if (ok && current()) { ctl.go("D17"); void loadRoster().then(render); }
    });
  },
  endAfterShift() {
    const after = snapshot?.run?.state === "active" ? snapshot.capabilities?.endAfterShift : undefined;
    const pin = ui.pin;
    ui.pin = ""; // one attempt per PIN entry, as with unlock
    if (!after?.available) { render(); return; }
    const lockout = sessionLockout();
    if (lockout.remainingS > 0 || lockout.checking) { render(); return; }
    // One requestId per trip until the device answers, so a retry never ends twice.
    const key = `endAfterShift:${after.runId}`;
    ui.endingRunId = after.runId;
    const since = afterShiftCounts(observed(), after.runId);
    endWatch = null;
    let schoolAnswered = false, deviceSilent = false;
    void run(key, async () => {
      let r: Awaited<ReturnType<typeof api.endAfterShift>>;
      try {
        r = await api.endAfterShift(after.runId, ids.for(key), pin);
      } catch (err) {
        deviceSilent = noAnswer(err);
        throw err;
      }
      schoolAnswered = true;
      // No answer from the school: keep this requestId; the device resends the same end.
      if (r.endSync === "unknown") throw new ApiError(503, "SCHOOL_NO_ANSWER", r.message ?? "No answer from the school.");
    }).then(async () => {
      await fetchSession().catch(() => null); // a wrong PIN may have started the lockout
      // The school's answer is read from the polled state for this trip, so it
      // follows later changes instead of freezing this reply on screen.
      if (schoolAnswered) ui.message = null;
      // The device may still be waiting on the school: its answer replaces this
      // timeout as soon as a poll shows it.
      else if (deviceSilent) endWatch = { runId: after.runId, since, message: ui.message };
      render();
    });
  },
  endRun() {
    if (!ui.tripCloseoutReady || selectScreen(observed(), requested) !== "D23") return;
    const runId = snapshot?.run?.runId;
    if (!runId) return;
    void run("endRun", async () => {
      const r = await api.endRun(runId, ids.for("endRun"));
      if (r.message) ui.message = { kind: "problem", text: r.message };
    }).then((ok) => {
      if (ok) ctl.go("D24");
    });
  },
  removeStop(stopId) {
    const id = ui.draftId;
    if (!id) return;
    void run(null, () => api.removeStop(id, stopId), "Stop removed.").then(async () => {
      ui.confirmRemoveStopId = null;
      await refreshDetail();
      render();
    });
  },
};

async function loadPreparation(): Promise<void> {
  const route = ui.routeVersionId;
  const driver = currentSession()?.driver;
  const generation = ++preparationGeneration;
  clearTimeout(preparationExpiry);
  preparation = { ...emptyPreparation(), loading: true };
  render();
  if (!route || !driver) { preparation.loading = false; render(); return; }
  try {
    const data = await api.routeRoster(route);
    if (generation === preparationGeneration && ui.routeVersionId === route && currentSession()?.driver === driver && snapshot?.session?.unlocked) {
      preparation = { ...emptyPreparation(), data, receivedAt: performance.now() };
      preparationExpiry = setTimeout(() => {
        if (generation === preparationGeneration) render();
      }, Math.ceil(data.remainingMs));
    }
  } catch (error) {
    if (generation === preparationGeneration) preparation = { ...emptyPreparation(), error: error instanceof ApiError ? error.message : "No answer from the device. Refresh the route roster." };
  }
  if (generation === preparationGeneration) preparation.loading = false;
  render();
}

const preparationCtl: PreparationController = {
  back: () => ctl.go("D12"),
  choose(route) { ui.routeVersionId = route; clearPages(); void loadPreparation(); },
  reload() { void loadPreparation(); },
  enrollment() { sctl.chooseQr("route_enrollment"); },
  details(assignmentId) { preparation.assignmentId = assignmentId; render(); },
  panel(panel) { preparation.panel = panel; render(); },
  filter(query) {
    preparation.query = { ...preparation.query, ...query };
    clearPages(`${PREPARATION_PAGE_SCOPE}:roster`);
    render();
  },
};

// ── QR codes and roster (D15-D19) ───────────────────────────────────

function routeLabel(id: string | null): string | null {
  return currentSession()?.routes?.find((r) => r.routeVersionId === id)?.label ?? null;
}

/** Asks the device for the chosen code. The device reuses it until shortly before expiry. */
async function loadQr(): Promise<void> {
  if (qrLoading) return;
  qrLoading = true;
  qrLastTry = performance.now();
  const purpose = sui.qrPurpose;
  try {
    const driver = currentSession()?.driver;
    const route = snapshot?.run ? undefined : ui.routeVersionId ?? undefined;
    const code = await api.qrCode(purpose, purpose === "route_enrollment" ? route : undefined);
    if (sui.qrPurpose === purpose && currentSession()?.driver === driver && snapshot?.session?.unlocked && (purpose !== "route_enrollment" || snapshot?.run || ui.routeVersionId === route)) {
      sui.qr = code;
      sui.qrAt = performance.now();
      sui.qrError = null;
    }
  } catch (err) {
    if (sui.qrPurpose === purpose) {
      if (err instanceof ApiError) {
        sui.qr = null; // the device has no valid code to show
        sui.qrError = err.message;
      } else {
        // The device did not answer: a code it gave earlier still blanks on its own expiry.
        sui.qrError = "No answer from the device.";
      }
    }
  } finally {
    qrLoading = false;
  }
  render();
}

function qrDue(now: number): boolean {
  if (qrLoading) return false;
  if (sui.qr === null || sui.qrAt === null) return now - qrLastTry >= QR_RETRY_MS;
  return now - sui.qrAt >= Math.max(1_000, sui.qr.refreshInMs);
}

async function loadRoster(): Promise<void> {
  const state = sui;
  try {
    const r = await api.roster();
    if (sui !== state || r.runId !== snapshot?.run?.runId) return;
    sui.roster = r;
    sui.rosterAt = performance.now();
    sui.rosterError = null;
    sui.orphanActions = [];
  } catch (err) {
    if (sui !== state) return;
    if (err instanceof ApiError) {
      // Refused, locked, or nothing cached: show no roster at all.
      sui.roster = null;
      sui.rosterError = err.message;
      const actions = err.body["actions"];
      sui.orphanActions = Array.isArray(actions) ? (actions as RosterAction[]) : [];
    } else {
      sui.rosterError = "No answer from the device. This is the roster the screen last received.";
    }
  }
}

/**
 * The device's gates (session, request token, lock, parking, motion) refuse
 * before it looks the request up, so their refusal says nothing about it: like
 * no answer, the same request ID is retried and an unanswered correction stays.
 */
const GATE_REFUSALS = new Set(["NO_SESSION", "CSRF", "LOCKED", "NOT_PARKED", "MOVING"]);
function settles(err: unknown): boolean {
  return !noAnswer(err) && !(err instanceof ApiError && GATE_REFUSALS.has(err.code));
}

function studentAction(key: string, body: Record<string, unknown>, after?: (action: RosterAction) => void,
  refused?: () => void): void {
  if (sui.busy) return;
  const state = sui;
  sui.busy = true;
  sui.message = { kind: "pending", text: "Saving on this device…" };
  render();
  void api
    .rosterAction({ requestId: ids.for(key), ...body })
    .then((r) => {
      ids.answered(key);
      if (sui !== state) return;
      const msg = { kind: "pending" as const, text: `Saved on this device. ${syncLabel(r.action)}.` };
      sui.message = msg;
      setTimeout(() => {
        if (sui.message === msg) {
          sui.message = null;
          render();
        }
      }, 5_000);
      after?.(r.action);
    })
    .catch((err: unknown) => {
      if (settles(err)) ids.answered(key);
      if (sui !== state) return;
      if (settles(err)) refused?.();
      sui.message = {
        kind: "problem",
        text: err instanceof ApiError ? err.message : "No answer from the device. Tap again to retry the same change.",
      };
    })
    .finally(() => {
      if (sui !== state) return;
      sui.busy = false;
      void loadRoster().then(render);
    });
}

// ── D14 stop and D20 delay report ───────────────────────────────────

async function loadStop(): Promise<void> {
  const state = sui;
  try {
    const s = await api.stop();
    if (sui !== state || s.runId !== snapshot?.run?.runId) return;
    stop = s;
    stopAt = performance.now();
    stopError = null;
    // The same roster Show Students uses: one fetch, one cache on the device.
    sui.roster = s;
    sui.rosterAt = stopAt;
    sui.rosterError = null;
  } catch (err) {
    if (sui !== state) return;
    if (err instanceof ApiError) {
      stop = null; // refused or nothing cached: show no names at all
      stopError = err.message;
    } else {
      stop = null; // a stop from an earlier answer may no longer be where the bus is
      stopError = "No answer from the device, so the screen can't say which stop the bus is near.";
    }
  }
}

function openStop(): void {
  requested = "D14";
  // Never show the last stop while asking about this one: the bus may have moved.
  stop = null;
  stopAt = null;
  stopError = null;
  void loadStop().then(render);
  render();
}

const stopCtl: StopController & ReportController = {
  go(screen) {
    if (screen === "D20") rep = { ...emptyReportUi(), category: rep.category, minutes: rep.minutes };
    if (screen === "D14") {
      openStop();
      return;
    }
    ctl.go(screen);
  },
  openQr() {
    ctl.action("showQr");
  },
  openStudents() {
    const current = stop?.nearStop;
    sui.currentStop = current ? { stopId: current.stopId, label: current.label } : null;
    sui.query = { stopId: current?.stopId ?? null, search: "", filter: "all" };
    clearPages();
    ctl.action("showStudents");
  },
  setReport(patch) {
    Object.assign(rep, patch);
    rep.message = null;
    render();
  },
  sendReport() {
    const category = rep.category;
    if (rep.busy || category === null) return;
    const minutes = rep.minutes;
    // One requestId per choice: a retry after no answer resends the same report.
    const key = `report:${category}:${minutes ?? "none"}`;
    rep.busy = true;
    rep.message = { kind: "pending", text: "Saving on this device…" };
    render();
    void api
      .report(ids.for(key), category, minutes)
      .then(() => {
        ids.answered(key);
        rep = { ...emptyReportUi(), message: { kind: "pending", text: "Saved on this device. It shows as sent once the school server accepts it." } };
      })
      .catch((err: unknown) => {
        if (!noAnswer(err)) ids.answered(key);
        rep.message = {
          kind: "problem",
          text: err instanceof ApiError ? err.message : "No answer from the device. Tap Send again to retry the same report.",
        };
      })
      .finally(() => {
        rep.busy = false;
        void poll();
      });
  },
};

const sctl: StudentController = {
  go(screen) {
    sui.message = null;
    if (screen === "D19" && !selectedCorrection(sui)) {
      // Pin the record the driver is looking at now. An unanswered correction
      // for this student keeps its own frozen target instead.
      const row = sui.roster && sui.assignmentId ? rosterRows(sui.roster).find((r) => r.assignmentId === sui.assignmentId) : undefined;
      sui.reason = "";
      sui.correctionBaseline = row?.checkIn ?? null;
      sui.correctStatus = row?.checkIn?.status === "boarded" ? "not_boarded" : "boarded";
    }
    if (screen === "D18") sui.confirmRemove = false;
    ctl.go(screen);
  },
  setStudents(patch) {
    if (patch.query && JSON.stringify(patch.query) !== JSON.stringify(sui.query)) clearPages();
    Object.assign(sui, patch);
    render();
  },
  chooseQr(purpose: QrPurpose) {
    if (sui.qrPurpose !== purpose) {
      sui.qr = null; // never show one purpose's code under the other's label
      sui.qrAt = null;
    }
    sui.qrPurpose = purpose;
    sui.qrError = null;
    qrLastTry = -Infinity;
    requested = purpose === "trip_check_in" ? "D16" : "D15";
    void loadQr();
    render();
  },
  openStudent(assignmentId) {
    const row = sui.roster ? rosterRows(sui.roster).find((r) => r.assignmentId === assignmentId) : undefined;
    Object.assign(sui, {
      assignmentId,
      editingStudent: false,
      historyOpen: false,
      seat: row?.seatLabel ?? "",
      note: row?.driverNote ?? "",
      field: "seat",
      confirmRemove: false,
      reason: "",
    });
    this.go("D18");
  },
  record(assignmentId: string, status: AttendanceStatus) {
    if (sui.busy) return;
    const row = sui.roster ? rosterRows(sui.roster).find(r => r.assignmentId === assignmentId) : null;
    if (!row?.onRoster || row.checkIn || row.attendancePending) return;
    const key = `record:${snapshot?.run?.runId}:${assignmentId}:${status}`;
    sui.lastTap = { requestId: ids.for(key), assignmentId, name: row.name, status, at: performance.now() };
    studentAction(key, { type: "recordAttendance", assignmentId, status });
  },
  undoTap() {
    const tap = sui.lastTap;
    const runId = snapshot?.run?.runId;
    if (!tap || sui.busy || !runId || sui.roster?.runId !== runId) return;
    // Held with the student's corrections: another student's tap replaces this
    // shortcut, but the unanswered command keeps its exact retry in Details.
    const key = correctionKey(runId, tap.assignmentId);
    let held = sui.corrections.get(key);
    if (held && held.command.requestId !== tap.correction?.requestId) {
      // A full-form correction for this student is waiting: open it, frozen.
      // This shortcut shows other details, so it never sends that command.
      sui.assignmentId = tap.assignmentId;
      sui.rosterPanel = "list";
      this.go("D19");
      return;
    }
    if (!held) {
      const row = undoRecord(sui, performance.now());
      if (!row?.checkIn) return;
      held = { command: { requestId: crypto.randomUUID(), assignmentId: tap.assignmentId, expectedCurrentCheckInId: row.checkIn.checkInId,
        status: tap.status === "boarded" ? "not_boarded" : "boarded", reason: "Recorded the wrong attendance" }, reviewed: row.checkIn };
      sui.corrections.set(key, held);
    }
    const pending = held, command = held.command;
    tap.correction = { requestId: command.requestId, expectedCurrentCheckInId: command.expectedCurrentCheckInId, status: command.status };
    const settle = () => {
      if (sui.corrections.get(key) === pending) sui.corrections.delete(key);
      sui.lastTap = null;
      sui.rosterPanel = "list";
    };
    studentAction(`undo:${command.requestId}`, { ...command, type: "correctAttendance" }, settle, settle);
  },
  saveSeatNote() {
    const id = sui.assignmentId;
    if (!id) return;
    const seat = sui.seat.trim();
    const note = sui.note.trim();
    studentAction(`seat:${id}:${seat}:${note}`, { type: "setSeatNote", assignmentId: id, seatLabel: seat || null, driverNote: note || null });
  },
  correct() {
    const id = sui.assignmentId;
    const runId = snapshot?.run?.runId;
    if (!id || !runId || sui.busy || sui.roster?.runId !== runId) return;
    const key = correctionKey(runId, id);
    let pending = sui.corrections.get(key);
    if (!pending) {
      const reason = sui.reason.trim();
      const baseline = sui.correctionBaseline;
      const row = rosterRows(sui.roster).find((r) => r.assignmentId === id);
      // Never retarget: a record that changed since review must be reviewed again first.
      if (!reason || !baseline || row?.checkIn?.checkInId !== baseline.checkInId) return;
      const command = { requestId: crypto.randomUUID(), assignmentId: id,
        expectedCurrentCheckInId: baseline.checkInId, status: sui.correctStatus, reason };
      pending = { command, reviewed: baseline };
      sui.corrections.set(key, pending);
    }
    const { command: sent, reviewed } = pending;
    const stillEditing = () => requested === "D19" && sui.assignmentId === id;
    // An answered command also retires the quick-undo shortcut that sent it.
    const retireTap = () => { if (sui.lastTap?.correction?.requestId === sent.requestId) sui.lastTap = null; };
    studentAction(`correct:${sent.requestId}`, { ...sent, type: "correctAttendance" }, () => {
      retireTap();
      if (sui.corrections.get(key) === pending) sui.corrections.delete(key);
      if (stillEditing()) {
        sui.reason = "";
        ctl.go("D18");
      }
    }, () => {
      // A definite refusal ends this command; the typed reason stays for a reviewed retry.
      retireTap();
      if (sui.corrections.get(key) === pending) sui.corrections.delete(key);
      if (stillEditing()) {
        sui.correctionBaseline = reviewed;
        sui.correctStatus = sent.status;
        sui.reason = sent.reason;
      }
    });
  },
  reviewCorrectionTarget() {
    const row = sui.roster && sui.assignmentId ? rosterRows(sui.roster).find((r) => r.assignmentId === sui.assignmentId) : undefined;
    if (!row?.checkIn || selectedCorrection(sui)) return;
    sui.correctionBaseline = row.checkIn;
    sui.correctStatus = row.checkIn.status === "boarded" ? "not_boarded" : "boarded";
    sui.message = null;
    render();
  },
  remove() {
    const id = sui.assignmentId;
    const reason = sui.reason.trim();
    if (!id || !reason) return;
    studentAction(`remove:${id}:${reason}`, { type: "removeAssignment", assignmentId: id, reason }, () => {
      sui.confirmRemove = false;
      sui.reason = "";
      ctl.go("D17");
    });
  },
};

/** Home's lead tasks open the screens and actions that already enforce their gates. */
function homeTask(task: HomeTask | "endRun"): void {
  switch (task) {
    case "setupShift": return ctl.go("D26");
    case "unlock":
    case "endAfterShift": return ctl.go("D04");
    case "confirmParked": return ctl.confirmParked();
    case "continueRecording": return ctl.action("recordRoute");
    case "reviewLastTrip": return ctl.go("D24");
    case "startRoute": return ctl.action("startRoute");
    case "atStop": return openStop();
    case "endRun": return ctl.go("D23");
  }
}

/** The refused trip whose summary the driver opened while it showed the refusal: Home stops leading with it. */
let reviewedEndedRun: string | null = null;

function homePlanNow(o: Observed): HomePlan {
  // Before the first session answer the driver count is unknown, never "no shift".
  return homePlan(o, currentSession()?.drivers.length ?? null, reviewedEndedRun);
}

function dashboardControls(o: Observed, plan: HomePlan): (HTMLElement | null)[] {
  const s = o.snapshot?.session;
  if (!s) return [];
  // Unlock, Set up shift, Confirm parked, At this stop and End run live in the
  // plan's lead and tiles now; the heading keeps Lock driver and notices.
  const extra: (HTMLElement | null)[] = [];
  if (s.unlocked) {
    const driver = document.createElement("button"); driver.className = "btn driver-control";
    driver.textContent = "Lock driver";
    driver.onclick = () => ctl.lock();
    extra.push(driver);
    if (!parkedNow(o) && plan.primary !== "confirmParked") extra.push(parkedControl(o, ctl, ui));
  }
  // Student changes still waiting, and any rejection, even after the run ended.
  for (const line of [cancelledBanner(o), shiftEndingLine(o), ...studentChangeLines(o.snapshot?.studentChanges), ...reportLines(o.snapshot?.runReports)]) {
    if (!line) continue;
    const note = document.createElement("div");
    note.className = `banner lv-${line.level}`;
    note.textContent = line.text;
    extra.push(note);
  }
  if (s.unlocked && o.snapshot?.lastEndedRun && !o.snapshot.run && plan.primary !== "reviewLastTrip") {
    const last = document.createElement("button");
    last.className = "btn";
    last.textContent = "Last trip";
    last.onclick = () => ctl.go("D24");
    extra.push(last);
  }
  return extra;
}

function render(): void {
  const app = document.querySelector<HTMLElement>("#app");
  if (!app) return;
  guardPressTargets(app);
  const o = observed();
  const screen = selectScreen(o, requested);
  // Reviewed only once the summary on screen shows the refusal: the summary also opens right
  // after ending a trip, before the school has answered.
  if (screen === "D24" && lastTripNeedsReview(o) && o.snapshot?.lastEndedRun) reviewedEndedRun = o.snapshot.lastEndedRun.runId;
  if (screen !== shown) {
    if (shown === "D26") shiftFlow.leave();
    if (screen === "D23" || shown === "D23") {
      closeoutVisit++;
      ui.reviewTripDelivery = false;
      ui.tripCloseoutReady = false;
    }
    // A forced change (the bus moved, the service restarted) drops half-typed input.
    if (DETAIL_SCREENS.has(screen) && !DETAIL_SCREENS.has(shown)) void refreshDetail().then(render);
    if (screen === "D04") void fetchSession().then(render, () => undefined);
    // Leaving D14 drops its answer: the next visit may be at another stop.
    if (screen !== "D14") {
      stop = null;
      stopAt = null;
    }
    // Leaving the QR screen (or being moved off it) drops the code from memory.
    if (screen !== "D15" && screen !== "D16") {
      sui.qr = null;
      sui.qrAt = null;
    }
    if (!o.snapshot?.session?.unlocked) {
      // A locked screen keeps no names: the roster and the stop's students go.
      sui = emptyStudentUi();
      preparation = emptyPreparation();
      preparationGeneration++;
      clearTimeout(preparationExpiry);
      stop = null;
    }
    showingNotices = false;
    shown = screen;
  }
  const view = (() => {
    switch (screen) {
      case "D01":
        return startupView(o);
      case "D26":
        return shiftFlow.view(() => ctl.go("D04"));
      case "D04":
        return unlockView(o, currentSession(), ui, ctl, sessionLockout());
      case "D06":
        return libraryView(o, ui, ctl);
      case "D07":
        return newRecordingView(o, ui, ctl);
      case "D08":
        return recordingView(o, ui, ctl, deviceNowMs(o));
      case "D09":
        return editStopsView(o, ui, ctl);
      case "D10":
        return reviewView(o, ui, ctl, deviceNowMs(o));
      case "D11":
        return awaitingView(o, ui, ctl, deviceNowMs(o));
      case "D12":
        return preflightView(o, currentSession(), ui, ctl);
      case "D25": {
        const now = performance.now();
        if (preparationExpired(preparation, now)) {
          preparation = { ...emptyPreparation(), error: "The saved roster expired. Refresh to check again." };
          clearPages();
        }
        return preparationView(currentSession(), ui.routeVersionId, preparation, preparationCtl, now);
      }
      case "D13":
        return drivingView(o, ctl, [parkedControl(o, ctl, ui), shiftEndingNotice(o)], live);
      case "D15":
      case "D16":
        return qrView(o, sui, sctl, performance.now(), routeLabel(sui.qr?.routeVersionId ?? null));
      case "D17":
        return rosterView(sui, sctl, performance.now());
      case "D18":
        return detailView(sui, sctl, routeLabel(sui.roster?.routeVersionId ?? null));
      case "D14":
        return stopView(stop, stopError, stopCtl, stopAt === null ? 0 : performance.now() - stopAt, o.snapshot?.run);
      case "D20":
        return reportView(o, rep, stopCtl, deviceNowMs(o));
      case "D19":
        return correctionView(o, sui, sctl);
      case "D23":
        return endConfirmView(o, ui, ctl);
      case "D24":
        return summaryView(o, ui, ctl);
      case "D21":
        return diagnosticsView(o, ctl);
      case "D22":
        return offlineView(o, ctl);
      default: {
        const plan = homePlanNow(o);
        return showingNotices
          ? noticesView(dashboardControls(o, plan).filter((x): x is HTMLElement => x !== null && x.tagName !== "BUTTON"), () => { showingNotices = false; render(); })
          : dashboardView(o, ctl, plan, homeTask, dashboardControls(o, plan), live, () => { showingNotices = true; render(); });
      }
    }
  })();
  view.dataset["screen"] = screen;
  if (STUDENT_SCREENS.has(screen)) view.dataset.renderKey = mapContext;
  const pageScope = screen === "D25"
    ? `${PREPARATION_PAGE_SCOPE}:${preparation.panel}`
    : `${snapshot?.run?.runId ?? "home"}:${screen}:${sui.assignmentId ?? ""}`;
  paginateLists(view, pageScope, render);
  swap(app, 0, statusBar(o, ctl, deviceNowMs(o)));
  swap(app, 1, view);
  const hasNav = ["D05", "D06", "D20", "D21", "D22"].includes(screen);
  app.classList.toggle("has-navigation", hasNav);
  if (hasNav) swap(app, 2, navigation(o, screen, ctl));
  else app.children[2]?.remove();
  mountLiveMap(app, o, live, performance.now());
}

/**
 * Replaces a region only when its content changed. Rebuilding the DOM under
 * a finger every second would drop taps that land mid-rebuild.
 */
function swap(app: HTMLElement, index: number, next: HTMLElement): void {
  const current = app.children[index];
  if (current === undefined) app.append(next);
  else reconcile(current, next);
}

async function loadLiveMap(): Promise<void> {
  if (mapLoading || performance.now() - lastMapTry < 1_000) return;
  if (!snapshot?.session?.unlocked) { live = { data: null, receivedAt: 0, error: null }; clearLiveMap(); return; }
  mapLoading = true; lastMapTry = performance.now();
  const generation = mapGeneration;
  const runId = snapshot.run?.runId ?? null, boot = snapshot.process.bootId, driver = snapshot.session.driverName;
  const current = () => generation === mapGeneration && snapshot?.session?.unlocked && snapshot.process.bootId === boot &&
    (snapshot.run?.runId ?? null) === runId && snapshot.session.driverName === driver;
  try {
    const response = await fetch("/api/map", { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(4_000) });
    if (!response.ok) {
      if (current()) live = { data: null, receivedAt: 0, error: response.status === 403 ? "Driver access is unavailable. Unlock again." : "The device could not load this map.",
        denied: response.status === 403 };
      return;
    }
    const data = await response.json() as LiveMapResponse;
    if (current() && data.runId === runId) live = { data, receivedAt: performance.now(), error: null };
  } catch {
    // Only a drawn map has a last known position to point at; otherwise say what happens next.
    if (current()) live.error = live.data?.position ? "Map update failed. The position below is last known." : "Map update failed. Trying again.";
  } finally { mapLoading = false; render(); }
}

let polling = false;
let polls = 0;
let lockedSessionPolls = 0;
let reviewPolls = 0;

async function poll(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const previousBoot = snapshot?.process.bootId;
    const previousDriverContext = driverContext(snapshot);
    const previousRun = snapshot?.run?.runId;
    const closeoutRequest = shown === "D23" ? closeoutVisit : null;
    snapshot = await fetchSnapshot(closeoutRequest !== null);
    if (previousDriverContext !== driverContext(snapshot)) driverContextRevision++;
    if (previousBoot !== undefined && previousBoot !== snapshot.process.bootId) {
      ui.pin = "";
      if (shown === "D04") ui.message = null;
      void fetchSession().then(render, render);
    }
    receivedAt = performance.now();
    pollFailed = false;
    if (endWatch && (ui.message !== endWatch.message || afterShiftAnswered(observed(), endWatch.runId, endWatch.since))) {
      if (ui.message === endWatch.message) ui.message = null;
      endWatch = null;
    }
    const context = JSON.stringify([snapshot.process.bootId, snapshot.run?.runId, snapshot.session?.unlocked, snapshot.session?.driverId, snapshot.session?.driverName]);
    if (context !== mapContext) {
      closeoutVisit++;
      ui.reviewTripDelivery = false;
      ui.tripCloseoutReady = false;
      preparationGeneration++;
      preparation = emptyPreparation();
      clearTimeout(preparationExpiry);
      void fetchSession().then(() => { if (requested === "D25") void loadPreparation(); else render(); }, render);
      library.reset();
      if (shown === "D06" && snapshot.session?.unlocked) void refreshDrafts();
      mapContext = context; clearPages(); mapGeneration++; live = { data: null, receivedAt: 0, error: null }; clearLiveMap();
      const confirmation = startNotice?.runId === snapshot.run?.runId
        && startNotice?.driverContext === driverContext(snapshot) ? startNotice.message : null;
      sui = studentUiFor(snapshot);
      sui.message = confirmation;
      startNotice = null;
      stop = null; stopAt = null; stopError = null;
    }
    if (closeoutRequest === closeoutVisit && snapshot.run?.runId === previousRun) {
      ui.tripCloseoutReady = true;
    }
    if (shown === "D26" && ++polls % 3 === 0) void shiftFlow.refresh();
    // Locked Home leads with Set up shift or Unlock from the session's drivers,
    // which a background shift installation changes: read it again.
    if (shown === "D05" && snapshot.session?.unlocked !== true && ++lockedSessionPolls % 3 === 0) void fetchSession().then(render, () => undefined);
    void loadLiveMap();
    // Keep the open draft current while recording (every few seconds).
    if (DETAIL_SCREENS.has(shown) && ++polls % 3 === 0) await refreshDetail();
    // Review decisions take minutes; ask about every half minute while shown.
    if (REVIEW_SCREENS.has(shown) && ++reviewPolls % 30 === 0) await refreshReview();
    // The roster and its queued changes, every few seconds while it is open.
    if (shown === "D14" && ++polls % 3 === 0) await loadStop();
    else if (STUDENT_SCREENS.has(shown) && !["D14", "D15", "D16", "D20"].includes(shown) && ++polls % 3 === 0) await loadRoster();
    if ((shown === "D15" || shown === "D16") && qrDue(performance.now())) void loadQr();
  } catch {
    pollFailed = true;
  } finally {
    polling = false;
  }
  render();
}

async function pollForever(): Promise<void> {
  // One request at a time: a slow answer never stacks up overlapping polls.
  for (;;) {
    await poll();
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

render();
void fetchSession().catch(() => null);
void pollForever();
// Ages advance between polls even if the service goes quiet.
setInterval(() => {
  const lockoutMessage = ui.message;
  if (shown === "D04") void refreshExpiredLockout().then((refreshed) => {
    if (refreshed && shown === "D04" && ui.message === lockoutMessage && sessionLockout().remainingS === 0) ui.message = null;
    render();
  }, render);
  render();
}, 1_000);
