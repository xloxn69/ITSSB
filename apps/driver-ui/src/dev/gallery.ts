import { preparedStartRun } from "@itssb/contracts/fixtures";
/**
 * Development-only gallery of the driver screen's student states (D15–D18)
 * and route review states (D06, D10, D11),
 * rendered from fictional data with the real view functions. Used by
 * `bun run screenshots`; never part of the device build (vite builds
 * index.html only). `gallery.html?state=<name>`.
 */
import {
  awaitingView,
  cancelledBanner,
  type Controller,
  editStopsView,
  endConfirmView,
  libraryView,
  newRecordingView,
  preflightView,
  recordingView,
  reviewView,
  shiftEndingNotice,
  summaryView,
  type UiState,
  unlockView,
} from "../flows.js";
import type { SessionInfo } from "../api.js";
import type { DraftDetail, DraftSummary, EndedRun, SubmissionDetail } from "../snapshot.js";
import { css } from "../styles.js";
import { homePlan, type ScreenId } from "../screens.js";
import { correctionKey, correctionView, detailView, emptyStudentUi, qrView, rosterView, type StudentController, type StudentUi } from "../studentViews.js";
import { type DeviceQrCode, type RosterAction, type RosterResponse, studentChangeLines } from "../students.js";
import type { StoragePart } from "../snapshot.js";
import { dashboardView, noticesView, diagnosticsView, drivingView, h, offlineView, startupView, statusBar, navigation } from "../views.js";
import { emptyReportUi, type ReportUi, reportView, type RunReport, type StopResponse, stopView } from "../stopViews.js";
import { paginateLists } from "../pagination.js";
import { mountLiveMap, type MapObservation } from "../liveMap.js";
import { observed, snapshot } from "../testing.js";

const RUN = "demo_run_001";
const tripIdentity = preparedStartRun.tripIdentity;
const activeTrip = { runId: RUN, state: "active" as const, tripIdentity };
const NOW = 1_795_608_600_000;
const longTrip = { ...activeTrip, tripIdentity: {
  ...tripIdentity, busLabel: "車".repeat(60), routeLabel: "W".repeat(100),
  serviceDate: "2026-11-25", startedAtMs: Date.UTC(2026, 10, 26, 5, 1),
} };
const o = observed(snapshot({ run: activeTrip, session: { unlocked: true, driverName: "Dana Driver" } }));

const checkInCode: DeviceQrCode = {
  purpose: "trip_check_in",
  label: "Check in for this trip",
  token: "EXMPLEN0TREALT0KEN00",
  linkPath: "/checkin",
  expiresAtMs: NOW + 420_000,
  remainingMs: 420_000,
  refreshInMs: 300_000,
  runId: RUN,
  routeVersionId: "demo_route_version_003",
  refreshFailed: false,
};
const joinCode: DeviceQrCode = {
  ...checkInCode,
  purpose: "route_enrollment",
  label: "Join this route",
  token: "DEMXJ01NR0VTEC0DE000",
  linkPath: "/join",
  remainingMs: 22 * 3_600_000,
};

const at = (min: number) => NOW - min * 60_000;
const action = (over: Partial<RosterAction>): RosterAction => ({
  requestId: "req",
  type: "recordAttendance",
  assignmentId: "demo_assignment_003",
  studentDisplayName: "Drew NoPhone",
  runId: RUN,
  sync: "pending",
  result: null,
  code: null,
  problem: null,
  checkIn: null,
  capturedAtMs: at(2),
  details: { status: "boarded" },
  ...over,
});

const roster = (actions: RosterAction[], stale = false): RosterResponse => ({
  runId: RUN,
  routeVersionId: "demo_route_version_003",
  fetchedAtMs: at(stale ? 9 : 0),
  ageMs: stale ? 540_000 : 2_000,
  stale,
  staleReason: stale ? "The school server isn't answering. Showing the last roster." : null,
  actions,
  students: [
    {
      assignmentId: "demo_assignment_002",
      studentDisplayName: "Blake Example",
      stopId: "demo_stop_001",
      stopLabel: "Oak & Pine",
      stopSequence: 0,
      seatLabel: null,
      driverNote: null,
      checkIn: null,
    },
    {
      assignmentId: "demo_assignment_003",
      studentDisplayName: "Drew NoPhone",
      stopId: "demo_stop_001",
      stopLabel: "Oak & Pine",
      stopSequence: 0,
      seatLabel: null,
      driverNote: null,
      checkIn: null,
    },
    {
      assignmentId: "demo_assignment_001",
      studentDisplayName: "Sam Example",
      stopId: "demo_stop_002",
      stopLabel: "Maple Court",
      stopSequence: 1,
      seatLabel: "4A",
      driverNote: "Sits near the front",
      checkIn: { checkInId: "c1", status: "boarded", source: "student_qr_claim", recordedAtMs: at(6), receivedAtMs: at(6) },
    },
    {
      assignmentId: "demo_assignment_004",
      studentDisplayName: "Casey Sample",
      stopId: "demo_stop_003",
      stopLabel: "Cedar Park",
      stopSequence: 2,
      seatLabel: null,
      driverNote: null,
      checkIn: { checkInId: "c2", status: "not_boarded", source: "staff_correction", recordedAtMs: at(4), receivedAtMs: at(3) },
    },
  ],
});

const pending = action({ requestId: "r1" });
const reviewedRecord = { checkInId: "c1", status: "boarded" as const, source: "student_qr_claim" as const, recordedAtMs: at(6), receivedAtMs: at(6) };
const synced = action({
  requestId: "r2",
  assignmentId: "demo_assignment_004",
  studentDisplayName: "Casey Sample",
  type: "correctAttendance",
  sync: "synced",
  result: "accepted",
  details: { status: "not_boarded", reason: "Scanned but stayed home" },
});
const removal = action({ requestId: "r3", type: "removeAssignment", assignmentId: "demo_assignment_002", studentDisplayName: "Blake Example", details: { reason: "Moved schools" } });
const rejected = action({
  requestId: "r4",
  type: "removeAssignment",
  assignmentId: "demo_assignment_002",
  studentDisplayName: "Blake Example",
  sync: "rejected",
  result: "rejected",
  code: "grant_not_authorized",
  problem: "The school server refused this: the driver was not authorized for it when it was recorded. Ask staff to make the change.",
  details: { reason: "Moved schools" },
});

const states: Record<string, Partial<StudentUi>> = {
  "qr-check-in": { qrPurpose: "trip_check_in", qr: checkInCode, qrAt: NOW },
  "qr-long-trip-identity": { qrPurpose: "trip_check_in", qr: checkInCode, qrAt: NOW },
  "qr-join": { qrPurpose: "route_enrollment", qr: joinCode, qrAt: NOW },
  "qr-refresh-failed": { qrPurpose: "trip_check_in", qr: { ...checkInCode, refreshFailed: true, remainingMs: 70_000 }, qrAt: NOW },
  "qr-expired": { qrPurpose: "trip_check_in", qr: { ...checkInCode, remainingMs: 0 }, qrAt: NOW },
  "qr-unavailable": { qrPurpose: "trip_check_in", qr: null, qrError: "The school server isn't answering, so no check-in code can be shown. Use Show Students to record students." },
  roster: { roster: roster([synced]), rosterAt: NOW },
  "roster-pending": { roster: roster([pending, removal]), rosterAt: NOW },
  "roster-stale": { roster: roster([pending], true), rosterAt: NOW },
  "roster-rejected": { roster: roster([rejected]), rosterAt: NOW },
  detail: { roster: roster([]), rosterAt: NOW, assignmentId: "demo_assignment_001", seat: "4A", note: "Sits near the front" },
  "detail-confirm-remove": { roster: roster([]), rosterAt: NOW, assignmentId: "demo_assignment_002", confirmRemove: true, field: "reason", reason: "Moved schools" },
  correction: { roster: roster([]), rosterAt: NOW, assignmentId: "demo_assignment_001", correctStatus: "not_boarded", field: "reason", reason: "Scanned but stayed home",
    correctionBaseline: reviewedRecord },
  // School staff changed the record after the driver opened the form: Save waits for review.
  "correction-changed": { roster: roster([]), rosterAt: NOW, assignmentId: "demo_assignment_001", correctStatus: "not_boarded", field: "reason", reason: "Scanned but stayed home",
    correctionBaseline: { ...reviewedRecord, checkInId: "c0", source: "staff_recorded", recordedAtMs: at(9), receivedAtMs: at(9) } },
  // The device never answered: the exact command is locked for an identical retry.
  "correction-unanswered": { roster: roster([]), rosterAt: NOW, assignmentId: "demo_assignment_001", correctionBaseline: reviewedRecord,
    corrections: new Map([[correctionKey(RUN, "demo_assignment_001"), {
      reviewed: reviewedRecord,
      command: { requestId: "fictional-correction", assignmentId: "demo_assignment_001", expectedCurrentCheckInId: "c1", status: "not_boarded", reason: "Scanned but stayed home" },
    }]]),
    message: { kind: "problem", text: "No answer from the device. Tap again to retry the same change." } },
};

const noop: StudentController = {
  reviewCorrectionTarget: () => {},
  go: (_s: ScreenId | null) => {},
  setStudents: () => {},
  chooseQr: () => {},
  openStudent: () => {},
  record: () => {},
  undoTap: () => {},
  saveSeatNote: () => {},
  correct: () => {},
  remove: () => {},
};

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
const params = new URLSearchParams(location.search);
const name = params.get("state") ?? "qr-check-in";
const ui: StudentUi = { ...emptyStudentUi(), ...states[name] };
if (params.has("maximumText") && ["detail", "detail-confirm-remove", "correction"].includes(name)) {
  const maximumText = "A fictional driver note explaining the change and giving the school enough context to review it. ".repeat(3).slice(0, 200);
  ui.note = maximumText;
  ui.reason = maximumText;
  ui.field = name === "detail" ? "note" : "reason";
  if (name === "detail") ui.editingStudent = true;
}
const dashboard = () => {
  // After the run ended: one change still waiting, one rejected.
  const ended = observed(snapshot({ run: null, session: { unlocked: true, driverName: "Dana Driver" } , studentChanges: { pending: 1, rejected: [rejected] } }));
  const lines = studentChangeLines(ended.snapshot?.studentChanges).map((l) => h("div", { class: `banner lv-${l.level}` }, l.text));
  return noticesView(lines, () => {});
};
// D14: staff cancelled this bus's run (GPS was lost, the driver couldn't end it).
const cancelledRun: EndedRun = {
  runId: RUN,
  endedBy: "school",
  cancelledAtMs: at(4),
  cancelNotedAtMs: at(3),
  endedAtMs: at(4),
  endSync: "not_needed",
  endError: null,
  endAttempts: 0,
  positionsRecorded: 412,
  positionsWaiting: 0,
  positionsAccepted: 409,
  positionsRejected: 3,
};
// What the Pi reports a few minutes later: GPS still lost, online, the
// driver unlocked, actions as the device offers them with no active run.
const cancelledSnapshot = (lastEndedRun: EndedRun) =>
  snapshot({
    generatedAtMs: NOW,
    gps: { status: "no_fix", gpsd: "connected", receivers: 1, lastReportAgeMs: 600, lastValidFixAgeMs: 540_000, lastValidFixCapturedAtMs: at(9), lastValidFixMode: 3 },
    network: { status: "online", detail: null, lastCheckedAtMs: NOW - 4_000, lastOnlineAtMs: NOW - 4_000 },
    backend: { status: "ok", detail: null, lastOkAtMs: NOW - 4_000 },
    outbox: { pending: 0, acknowledged: 409, rejected: 3, oldestPendingCapturedAtMs: null },
    run: null,
    motion: { state: "unknown", parked: false },
    session: { unlocked: true, driverName: "Dana Driver" },
    capabilities: {
      recordRoute: { available: true },
      startRoute: { available: true },
      showQr: { available: false, reason: "Start a run first. Codes and the roster belong to the active run." },
      showStudents: { available: false, reason: "Start a run first. Codes and the roster belong to the active run." },
      submitRoute: { available: true },
      reviseRoute: { available: true },
    },
    lastEndedRun,
  });
const cancelledO = observed(cancelledSnapshot(cancelledRun));
// The race: the driver ended on the bus after staff cancelled, before the Pi heard.
const cancelledAfterEndO = observed(
  cancelledSnapshot({ ...cancelledRun, driverEndedAtMs: at(2), endSync: "rejected", endError: "RUN_NOT_ACTIVE", endAttempts: 2 }),
);
const button = (label: string, primary = false) => h("button", { class: primary ? "btn primary" : "btn" }, label);
const cancelledDashboard = () => {
  const nav = { go: () => {}, action: () => {} };
  const line = cancelledBanner(cancelledO);
  // The same controls main.ts adds: Lock driver, the banner, and Last trip.
  const controls = [button("Lock driver"), line ? h("div", { class: `banner lv-${line.level}` }, line.text) : null, button("Last trip")];
  return h("div", {}, statusBar(cancelledO, nav), dashboardView(cancelledO, nav, homePlan(cancelledO, 1), () => {}, controls));
};
const cancelledSummary = (so: typeof cancelledO) => h("div", {}, statusBar(so, { go: () => {}, action: () => {} }), summaryView(so, draftUi(null), draftCtl));
// D12: low space (warning) and nearly full (critical, recording reduced), during a run.
const MB = 1_000_000;
const storageFor = (level: "warning" | "critical"): StoragePart => ({
  level,
  recording: level === "critical" ? "reduced" : "normal",
  reducedIntervalS: 60,
  disk: { level, freeBytes: level === "critical" ? 95 * MB : 410 * MB, totalBytes: 29_000 * MB, warnFreeBytes: 512 * MB, criticalFreeBytes: 128 * MB, error: null },
  queue: { level: "ok", pending: 184, warnPending: 10_000, criticalPending: 50_000 },
});
const storageScreen = (level: "warning" | "critical", unknownDisk = false) => {
  const storage = storageFor(level);
  if (unknownDisk) {
    storage.disk = { ...storage.disk, level: "unknown", freeBytes: null, error: "OSError" };
    storage.queue = { ...storage.queue, level, pending: level === "critical" ? 50_000 : 10_000 };
  }
  const so = observed(
    snapshot({
      gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 300, lastValidFixAgeMs: 400, lastValidFixCapturedAtMs: NOW - 400, lastValidFixMode: 3 },
      network: { status: "offline", detail: null, lastCheckedAtMs: NOW - 2_000, lastOnlineAtMs: NOW - 900_000 },
      backend: { status: "unreachable", detail: null, lastOkAtMs: NOW - 900_000 },
      outbox: { pending: unknownDisk ? storage.queue.pending : 184, acknowledged: 0, rejected: 0, oldestPendingCapturedAtMs: NOW - 900_000 },
      run: { runId: RUN, state: "active" },
      motion: { state: "moving", parked: false },
      storage,
      generatedAtMs: NOW,
    }),
  );
  const nav = { go: () => {}, action: () => {} };
  return h("div", {}, statusBar(so, nav), drivingView(so, nav));
};
// ── Route review (D06, D10, D11) ──
const parkedO = observed(
  snapshot({
    generatedAtMs: NOW,
    motion: { state: "stopped", parked: true },
    session: { unlocked: true, driverName: "Dana Driver" },
    capabilities: { submitRoute: { available: true }, reviseRoute: { available: true } },
  }),
);
const sub = (over: Partial<SubmissionDetail>): SubmissionDetail => ({
  requestId: "4f1e2d3c-5b6a-4978-8a6b-5c4d3e2f1a0b",
  queuedAtMs: at(40),
  attempts: 0,
  waitingReason: null,
  code: null,
  problem: null,
  decisionReason: null,
  reviewedAtMs: null,
  reviewCheckedAtMs: null,
  ...over,
});
const base: DraftDetail = {
  draftId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
  name: "Maple Loop Morning",
  direction: "to_school",
  status: "finished",
  submission: "not_submitted",
  submissionDetail: null,
  startedAtMs: at(75),
  finishedAtMs: at(50),
  pointCount: 9,
  gapCount: 1,
  lastPointCapturedAtMs: at(50),
  stopCount: 3,
  path: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
    capturedAtMs: at(75 - i * 3),
    latitude: 34.1 + i * 0.0006,
    longitude: -83.98 + (i > 4 ? (i - 4) * 0.0008 : 0),
    gapBefore: i === 6,
  })),
  stops: [
    { stopId: "s1", position: 1, name: "Example Oak Corner", latitude: 34.1012, longitude: -83.98, capturedAtMs: at(72) },
    { stopId: "s2", position: 2, name: "Example Elm Court", latitude: 34.1024, longitude: -83.98, capturedAtMs: at(66) },
    { stopId: "s3", position: 3, name: "Example School Gate", latitude: 34.1048, longitude: -83.9768, capturedAtMs: at(51) },
  ],
};
const drafts: Record<string, DraftDetail> = {
  "review-draft": base,
  "review-pending": { ...base, submission: "pending", submissionDetail: sub({ attempts: 2, queuedAtMs: at(3) }) },
  "review-refused": {
    ...base,
    submission: "refused",
    submissionDetail: sub({
      code: "grant_not_authorized",
      problem: "Your driver shift had ended or was withdrawn when this reached the school server. Ask the office to approve a new shift; once it is installed, submit again.",
    }),
  },
  "review-awaiting": { ...base, submission: "submitted", submissionDetail: sub({ reviewCheckedAtMs: at(2) }) },
  "review-approved": { ...base, submission: "approved", submissionDetail: sub({ reviewCheckedAtMs: at(1), reviewedAtMs: at(12) }) },
  "review-rejected": {
    ...base,
    submission: "rejected",
    submissionDetail: sub({ reviewCheckedAtMs: at(1), reviewedAtMs: at(12), decisionReason: "Stop 2 is on the wrong side of the road." }),
  },
};
const summary = ({ path: _p, stops: _s, ...d }: DraftDetail, over: Partial<DraftSummary> = {}): DraftSummary => ({ ...d, ...over });
const library: DraftSummary[] = [
  summary(drafts["review-awaiting"]!, { name: "Maple Loop Morning" }),
  summary(drafts["review-pending"]!, { draftId: "d2", name: "Maple Loop Afternoon", direction: "from_school" }),
  summary(drafts["review-rejected"]!, { draftId: "d3", name: "Cedar Hill Morning" }),
  summary(drafts["review-approved"]!, { draftId: "d4", name: "Birch Road Morning" }),
  summary(base, { draftId: "d5", name: "Birch Road Afternoon", direction: "from_school" }),
];
const draftUi = (detail: DraftDetail | null): UiState => ({
  draftId: detail?.draftId ?? null,
  detail,
  detailAt: detail ? performance.now() : null,
  detailError: null,
  detailLoading: false,
  library: { filter: "all", drafts: library.slice(0, 2).map(d => ({ ...d, archived: false })), total: library.length, cursor: null,
    nextCursor: "fictional_next", previous: [], loading: false, error: null },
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
  tripCloseoutReady: true,
});
const draftCtl: Controller = {
  go: () => {},
  set: () => {},
  unlock: () => {},
  lock: () => {},
  confirmParked: () => {},
  openDraft: () => {},
  filterDrafts: () => {}, pageDrafts: () => {}, refreshDrafts: () => {}, archiveDraft: () => {},
  startRecording: () => {}, reviseDraft: () => {},
  markStop: () => {},
  finish: () => {},
  submitDraft: () => {},
  refreshReview: () => {},
  refreshDetail: () => {},
  renameStop: () => {},
  moveStop: () => {},
  removeStop: () => {},
  startRun: () => {},
  endRun: () => {},
  endAfterShift: () => {},
};
const reviewState = (): HTMLElement => {
  if (name === "review-library") {
    const libraryUi = draftUi(null);
    const host = h("div", { class: "gallery-shell has-navigation" });
    let page = 0;
    const draw = () => {
      libraryUi.library.drafts = library.slice(page * 2, page * 2 + 2).map(d => ({ ...d, archived: false }));
      libraryUi.library.previous = Array.from({ length: page }, (_, i) => i === 0 ? null : String(i));
      libraryUi.library.nextCursor = (page + 1) * 2 < library.length ? String(page + 1) : null;
      host.replaceChildren(statusBar(parkedO, coreNav, NOW), libraryView(parkedO, libraryUi, {
        ...draftCtl,
        pageDrafts(next) { page += next ? 1 : -1; draw(); },
      }), navigation(parkedO, "D06", coreNav));
    };
    draw();
    return host;
  }
  const d = drafts[name]!;
  const sent = d.submission === "submitted" || d.submission === "approved" || d.submission === "rejected";
  return sent ? awaitingView(parkedO, draftUi(d), draftCtl, NOW) : reviewView(parkedO, draftUi(d), draftCtl, NOW);
};

// D21 with measurements, and on a machine that cannot read them.
const diagnostics = (): HTMLElement => {
  const unavailable = name === "diagnostics-unavailable";
  const s = snapshot({
    backend: { status: "ok", detail: null, lastOkAtMs: 1_795_608_000_000 - 4_000 },
    network: { status: "online", detail: null, lastCheckedAtMs: 1_795_608_000_000 - 4_000, lastOnlineAtMs: 1_795_608_000_000 - 4_000 },
    upload: { consecutiveFailures: 0, retriesSinceStart: 6, lastErrorClass: "http_503", lastErrorAtMs: 1_795_608_000_000 - 1_260_000 },
    system: unavailable
      ? { processRssBytes: null, memAvailableBytes: null, cpuTemperatureC: null, databaseBytes: 3_158_016 }
      : { processRssBytes: 41_236_000, memAvailableBytes: 1_203_572_000, cpuTemperatureC: 48.3, databaseBytes: 3_158_016 },
  });
  return diagnosticsView(observed(s), { go: () => {}, action: () => {} });
};

// ── D14 stopped at a bus stop, D20 delay report ──
const oak = { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, distanceM: 14 };
const stopBase = (): StopResponse => ({
  ...roster([action({ requestId: "r5", assignmentId: "demo_assignment_003", sync: "pending" })]),
  stops: [
    { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0 },
    { stopId: "demo_stop_002", label: "Maple Court", sequence: 1 },
    { stopId: "demo_stop_003", label: "Cedar Park", sequence: 2 },
  ],
  position: "fresh",
  nearStop: oak,
  nearestStop: oak,
  nearRadiusM: 75,
});
const stopStates: Record<string, StopResponse> = {
  "stop-near": stopBase(),
  "stop-far": { ...stopBase(), nearStop: null, nearestStop: { ...oak, label: "Maple Court", distanceM: 420 } },
  "stop-unknown": { ...stopBase(), position: "unknown", nearStop: null, nearestStop: null },
};
const runReport = (over: Partial<RunReport>): RunReport => ({
  requestId: "q1",
  runId: RUN,
  category: "traffic",
  minutes: 10,
  sync: "pending",
  capturedAtMs: at(3),
  resolvedAtMs: null,
  attempts: 2,
  waitingReason: null,
  problem: null,
  ...over,
});
const reportStates: Record<string, { ui: ReportUi; reports: RunReport[] }> = {
  "report-refused-history": { ui: { ...emptyReportUi(), historyOpen: true }, reports: [runReport({ sync: "refused", problem: "The driver authorization ended before this reached the school server. Ask staff to make the change." })] },
  "report-reasons": { ui: emptyReportUi(), reports: [] },
  "report-history": { ui: { ...emptyReportUi(), historyOpen: true }, reports: [runReport({}), runReport({ requestId: "q2" }), runReport({ requestId: "q3" })] },
  "report-choose": { ui: { ...emptyReportUi(), category: "traffic", minutes: 10 }, reports: [] },
  "report-pending": {
    ui: { ...emptyReportUi(), message: { kind: "pending", text: "Saved on this device. It shows as sent once the school server accepts it." } },
    reports: [runReport({})],
  },
  "report-sent-refused": {
    ui: emptyReportUi(),
    reports: [
      runReport({ requestId: "q2", category: "mechanical", minutes: null, sync: "sent", capturedAtMs: at(1), resolvedAtMs: at(1) }),
      runReport({
        requestId: "q3",
        category: "weather",
        minutes: 15,
        sync: "refused",
        capturedAtMs: at(20),
        problem: "Your driver authorization had ended or was withdrawn before this reached the school server. Tell your transport office.",
      }),
    ],
  },
};
const stopNav = { go: () => {}, openQr: () => {}, openStudents: () => {}, setReport: () => {}, sendReport: () => {} };
const stopObservation = () => observed(
    snapshot({
      generatedAtMs: NOW,
      gps: { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 300, lastValidFixAgeMs: 400, lastValidFixCapturedAtMs: NOW - 400, lastValidFixMode: 3 },
      run: activeTrip,
      motion: { state: "stopped", parked: true },
      session: { unlocked: true, driverName: "Dana Driver" },
      runReports: reportStates[name]?.reports ?? [],
    }),
  );
const stopScreen = (): HTMLElement => {
  const parkedRun = stopObservation();
  const nav = { go: () => {}, action: () => {} };
  const body = name.startsWith("stop")
    ? stopView(stopStates[name] ?? null, null, stopNav, 0, parkedRun.snapshot?.run)
    : reportView(parkedRun, reportStates[name]?.ui ?? emptyReportUi(), stopNav, NOW);
  return h("div", {}, statusBar(parkedRun, nav), body);
};

// ── Core driver screens: D01 startup, D04 unlock, D05 dashboard, D07–D09 recording,
// D12 preflight, D13 driving, end confirm, summary, and the offline view ──
const fix = (ageMs: number) => ({
  status: "valid" as const,
  gpsd: "connected" as const,
  receivers: 1,
  lastReportAgeMs: 300,
  lastValidFixAgeMs: ageMs,
  lastValidFixCapturedAtMs: NOW - ageMs,
  lastValidFixMode: 3,
});
const online = {
  network: { status: "online" as const, detail: null, lastCheckedAtMs: NOW - 3_000, lastOnlineAtMs: NOW - 3_000 },
  backend: { status: "ok" as const, detail: null, lastOkAtMs: NOW - 3_000 },
};
const allActions = {
  recordRoute: { available: true },
  startRoute: { available: true },
  showQr: { available: true },
  showStudents: { available: true },
  submitRoute: { available: true },
  reviseRoute: { available: true },
  reportDelay: { available: true },
};
const driver = { unlocked: true, driverName: "Dana Driver" };
const coreSession: SessionInfo = {
  csrfToken: "fictional",
  driver: { driverId: "demo_driver_001", displayName: "Dana Driver" },
  drivers: [
    { driverId: "demo_driver_001", displayName: "Dana Driver" },
    { driverId: "demo_driver_002", displayName: "Riley Relief" },
    { driverId: "demo_driver_003", displayName: "Taylor Substitute" },
  ],
  routes: [
    { routeVersionId: "demo_route_version_003", label: "Route 17 Morning" },
    { routeVersionId: "demo_route_version_004", label: "Route 17 Afternoon" },
    { routeVersionId: "demo_route_version_005", label: "Route 18 Morning" },
  ],
  lockoutRemainingS: 0,
};
const recordingDraft: DraftSummary = summary(base, { status: "recording", finishedAtMs: null, pointCount: 42, stopCount: 2, lastPointCapturedAtMs: NOW - 2_000 });
const coreSnap = (over: Parameters<typeof snapshot>[0]) => observed(snapshot({ generatedAtMs: NOW, ...over }));
const coreObserved: Record<string, () => ReturnType<typeof observed>> = {
  "startup": () => observed(null),
  "service-down": () => observed(null, 0, true),
  "unlock": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: { unlocked: false } }),
  // The trip outlived the shift that started it: only ending it is offered (docs/08 §6).
  "unlock-shift-ended": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: false }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000 } } }),
  // The school's answer for this trip comes from the device's polled state.
  "unlock-shift-ended-unanswered": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000,
      end: { status: "pending", code: "HTTP_503", message: "No answer from the school. The trip is still active on this bus and keeps reporting. Stop safely and try again." } } } }),
  // Saved on the bus, never sent (the bus moved, or the service restarted): nothing goes on its own.
  "unlock-shift-ended-unsent": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000,
      end: { status: "pending", code: null, sent: false, attempts: 0, message: "The end is saved on this bus but has not reached the school. The trip is still active; stop safely and end again to send it." } } } }),
  // The bus refused the end before sending anything (it moved during a slow reconnect).
  "unlock-shift-ended-not-sent": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000,
      end: { status: "pending", code: null, sent: false, attempts: 0, message: "The end is saved on this bus but has not reached the school. The trip is still active; stop safely and end again to send it." },
      notSent: { count: 1, latest: true, message: "Not sent: the bus moved or GPS went stale before this attempt could leave. Stop safely and end again." } } } }),
  // Withdrawn after the end was sent with no answer: only that saved end may go again.
  "unlock-shift-ended-resend": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, resendOnly: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000,
      reason: "The office withdrew this shift. Only the end already saved on this bus can be sent again, to learn whether the school accepted it.",
      end: { status: "pending", code: "HTTP_503", sent: true, attempts: 1, message: "No answer from the school. The trip is still active on this bus and keeps reporting. Stop safely and try again." } } } }),
  "unlock-shift-ended-refused": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000,
      end: { status: "rejected", code: "INVALID_REQUEST", message: "The school asked for an updated end because the bus kept reporting. The trip is still active; stop safely and end again." } } } }),
  "unlock-shift-ended-confirmed": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: null, session: { unlocked: false },
    capabilities: allActions, lastEndedRun: { runId: RUN, endedBy: "driver", endedAtMs: NOW - 60_000, endSync: "accepted", endError: null, endAttempts: 1,
      positionsRecorded: 412, positionsWaiting: 0, positionsAccepted: 412, positionsRejected: 0 } }),
  "unlock-shift-withdrawn": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: false }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: false, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: null, reason: "The office withdrew this shift. Ask the office to end this trip." } } }),
  // Read-only on the road: the shift ends during this trip (D13).
  "driving-shift-ending": () => coreSnap({ gps: fix(400), ...online, outbox: { pending: 1, acknowledged: 220, rejected: 0, oldestPendingCapturedAtMs: NOW - 1_000 }, run: { runId: RUN, state: "active" },
    motion: { state: "moving", parked: false }, session: { ...driver, shiftEndsAtMs: NOW + 20 * 60_000, shiftRemainingMs: 20 * 60_000 }, capabilities: allActions }),
  "preflight-shift-short": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true },
    session: { ...driver, shiftEndsAtMs: NOW + 25 * 60_000, shiftRemainingMs: 25 * 60_000 }, capabilities: allActions }),
  "dashboard": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  "dashboard-recording": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions, recording: recordingDraft }),
  "dashboard-long-stale": () => coreObserved["dashboard-long-labels"]!(),
  "dashboard-long-labels": () => {
    const base = coreObserved["dashboard-active"]!();
    return { ...base, snapshot: { ...base.snapshot!, run: { runId: RUN, state: "active" } } };
  },
  "dashboard-active": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: activeTrip, session: driver, capabilities: { ...allActions, startRoute: { available: false, reason: "A run is already active." }, recordRoute: { available: false, reason: "End this run before recording a route." } } }),
  // Map placeholders (A2-DRV-06): trip identity from the run, GPS wording from the fix only.
  "dashboard-map-no-trip": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  "dashboard-map-no-trip-no-gps": () => coreSnap({ gps: { status: "no_fix", gpsd: "connected", receivers: 1, lastReportAgeMs: 500, lastValidFixAgeMs: null, lastValidFixCapturedAtMs: null },
    ...online, motion: { state: "unknown", parked: false }, session: driver, capabilities: allActions }),
  "dashboard-long-trip-identity": () => {
    const base = coreObserved["dashboard-active"]!();
    return { ...base, snapshot: { ...base.snapshot!, run: longTrip } };
  },
  "dashboard-long-trip-disabled-roster": () => {
    const base = coreObserved["dashboard-long-trip-identity"]!();
    return { ...base, snapshot: { ...base.snapshot!, capabilities: {
      ...allActions,
      showQr: { available: false, reason: "The trip code is temporarily unavailable." },
      showStudents: { available: false, reason: "The trip roster has not loaded yet." },
    } } };
  },
  "dashboard-map-loading": () => coreObserved["dashboard-active"]!(),
  "dashboard-map-no-gps": () => ({ ...coreObserved["dashboard-active"]!(), snapshot: { ...coreObserved["dashboard-active"]!().snapshot!,
    gps: { status: "no_fix", gpsd: "connected", receivers: 1, lastReportAgeMs: 500, lastValidFixAgeMs: 95_000, lastValidFixCapturedAtMs: NOW - 95_000 } } }),
  "dashboard-map-denied": () => coreObserved["dashboard-active"]!(),
  "dashboard-map-shift-ended": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: false }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000 } } }),
  // Home leads with the stage's next permitted task (A2-DRV-05).
  "dashboard-no-shift": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: { unlocked: false },
    capabilities: { ...allActions, manageShift: { available: true } } }),
  "dashboard-last-trip-issue": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions,
    lastEndedRun: { runId: RUN, endedBy: "driver", endedAtMs: NOW - 20 * 60_000, endSync: "rejected", endError: "RUN_NOT_AUTHORIZED", endAttempts: 2,
      positionsRecorded: 410, positionsWaiting: 0, positionsAccepted: 410, positionsRejected: 0 } }),
  "dashboard-shift-ended": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: true, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: NOW - 12 * 60_000 } } }),
  "dashboard-shift-withdrawn": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, run: { runId: RUN, state: "active" }, session: { unlocked: false },
    capabilities: { ...allActions, endAfterShift: { available: false, runId: RUN, driverName: "Dana Example", shiftEndedAtMs: null,
      reason: "The office withdrew this shift. Ask the office to end this trip." } } }),
  "dashboard-locked": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: { unlocked: false }, capabilities: allActions }),
  "record-new": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  "recording": () => coreSnap({ gps: fix(400), ...online, motion: { state: "moving", parked: false }, session: driver, capabilities: allActions, recording: recordingDraft }),
  "edit-stops": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  "preflight-recording": () => ({ ...coreObserved["preflight"]!(), snapshot: { ...coreObserved["preflight"]!().snapshot!, recording: recordingDraft } }),
  "preflight": () => coreSnap({ gps: fix(400), ...online, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  // A failure the driver must act on is promoted while moving; normal health stays in the status bar.
  "driving-failure": () => coreSnap({ gps: fix(400), ...online, outbox: { pending: 3, acknowledged: 220, rejected: 0, oldestPendingCapturedAtMs: NOW - 4_000 }, run: { runId: RUN, state: "active" },
    motion: { state: "moving", parked: false }, session: driver, capabilities: allActions, recorder: { fault: "disk full" } }),
  "driving-live": () => coreSnap({ gps: fix(400), ...online, outbox: { pending: 1, acknowledged: 220, rejected: 0, oldestPendingCapturedAtMs: NOW - 1_000 }, run: { runId: RUN, state: "active" }, motion: { state: "moving", parked: false }, session: driver, capabilities: allActions }),
  "driving-offline": () => coreSnap({
    gps: fix(400),
    network: { status: "offline", detail: null, lastCheckedAtMs: NOW - 2_000, lastOnlineAtMs: NOW - 420_000 },
    backend: { status: "unreachable", detail: null, lastOkAtMs: NOW - 420_000 },
    outbox: { pending: 84, acknowledged: 220, rejected: 0, oldestPendingCapturedAtMs: NOW - 420_000 },
    run: { runId: RUN, state: "active" },
    motion: { state: "moving", parked: false },
    session: driver,
    capabilities: allActions,
  }),
  "driving-no-gps": () => coreSnap({
    gps: { status: "no_fix", gpsd: "connected", receivers: 1, lastReportAgeMs: 500, lastValidFixAgeMs: 95_000, lastValidFixCapturedAtMs: NOW - 95_000, lastValidFixMode: 3 },
    ...online,
    run: activeTrip,
    motion: { state: "unknown", parked: false },
    session: driver,
    capabilities: allActions,
  }),
  "driving-gps-office": () => ({ ...coreObserved["driving-no-gps"]!(), snapshot: { ...coreObserved["driving-no-gps"]!().snapshot!, operatingHelp: { busLabel: "Example Bus 12", officeContact: "Example transport office: radio dispatch channel 2" } } }),
  "driving-gps-restarted": () => ({ ...coreObserved["driving-gps-office"]!(), snapshot: { ...coreObserved["driving-gps-office"]!().snapshot!, gps: { status: "receiver_missing", gpsd: "connected", receivers: 0, lastValidFixAgeMs: null, lastValidFixCapturedAtMs: null }, network: { status: "offline" }, backend: { status: "unreachable" } } }),
  "end-confirm": () => coreSnap({ gps: fix(400), ...online, run: activeTrip, motion: { state: "stopped", parked: true }, session: driver, capabilities: allActions }),
  "end-long-trip-identity": () => ({ ...coreObserved["end-confirm"]!(), snapshot: { ...coreObserved["end-confirm"]!().snapshot!, run: longTrip } }),
  "end-confirm-refused": () => coreSnap({
    ...coreObserved["end-confirm"]!().snapshot!,
    outbox: { pending: 8, acknowledged: 20, rejected: 5 },
    tripCloseout: {
      runId: RUN, positions: { positionsRecorded: 17, positionsWaiting: 0, positionsAccepted: 14, positionsRejected: 3 },
      studentChanges: { waiting: 2, refused: 1 }, reports: { waiting: 0, refused: 1 },
    },
  }),
  "end-confirm-waiting": () => coreSnap({
    ...coreObserved["end-confirm"]!().snapshot!,
    outbox: { pending: 8, rejected: 2 },
    tripCloseout: {
      runId: RUN, positions: { positionsRecorded: 3, positionsWaiting: 2, positionsAccepted: 1, positionsRejected: 0 },
      studentChanges: { waiting: 1, refused: 0 }, reports: { waiting: 1, refused: 0 },
    },
  }),
  "end-confirm-details": () => coreObserved["end-confirm-refused"]!(),
  "summary-unknown": () => ({ ...coreObserved["summary"]!(), snapshot: { ...coreObserved["summary"]!().snapshot!, lastEndedRun: { runId: RUN, endedAtMs: NOW, endSync: "pending", endError: null, endAttempts: 0, positionsRecorded: 20, positionsWaiting: 0 } } }),
  "summary": () => coreSnap({
    gps: fix(400),
    ...online,
    motion: { state: "stopped", parked: true },
    session: driver,
    capabilities: allActions,
    lastEndedRun: { runId: RUN, tripIdentity, endedBy: "driver", endedAtMs: at(2), endSync: "accepted", endError: null, endAttempts: 1, positionsRecorded: 412, positionsWaiting: 0, positionsAccepted: 412, positionsRejected: 0 },
  }),
  "offline": () => coreSnap({
    gps: fix(400),
    network: { status: "offline", detail: null, lastCheckedAtMs: NOW - 2_000, lastOnlineAtMs: NOW - 900_000 },
    backend: { status: "unreachable", detail: null, lastOkAtMs: NOW - 900_000 },
    motion: { state: "stopped", parked: true },
    session: driver,
    capabilities: allActions,
  }),
};
const coreNav = { go: () => {}, action: () => {} };
/** The heading buttons main.ts adds on Home: Lock driver once unlocked; tasks are in the plan. */
const homeControls = (shown: ReturnType<typeof observed>): HTMLElement[] => shown.snapshot?.session?.unlocked ? [button("Lock driver")] : [];
// Fictional geometry only, exercising the production map renderer.
const galleryMap: MapObservation = {
  receivedAt: performance.now(), error: null,
  data: {
    runId: name.startsWith("driving") || name === "dashboard-long-trip-disabled-roster" ? RUN : null, generatedAtMs: NOW, serverNowMs: NOW,
    routeAgeMs: 0, routeStale: name === "driving-offline",
    routeMap: { busLabel: "Bus 12 (demo)", routeLabel: "Maple Loop (demo)", nextStopId: "s1", progressCapturedAtMs: NOW,
      path: base.path.map(({latitude, longitude}) => ({latitude, longitude})),
      eta: { arrivalAtMs: NOW + 180_000, generatedAtMs: NOW, validUntilMs: NOW + 60_000, lowerArrivalAtMs: null, upperArrivalAtMs: null, algorithmVersion: "demo", sourceEventId: "demo_event_001" } },
    stops: base.stops.map((s, i) => ({stopId: s.stopId, label: s.name, sequence: i, latitude: s.latitude, longitude: s.longitude})),
    position: name === "driving-no-gps" || name.startsWith("driving-gps-") ? null : {latitude: 34.1024, longitude: -83.98, capturedAtMs: NOW - 400, ageMs: 400, current: true},
  },
};
const coreScreen = (): HTMLElement => {
  const co = coreObserved[name]!();
  const withBar = (body: HTMLElement) => {
    const home = name.startsWith("dashboard");
    const wrapper = h("div", { class: `gallery-shell ${home ? "has-navigation" : ""}` }, statusBar(co, coreNav, NOW), body,
      home ? navigation(co, "D05", coreNav) : null);
    return wrapper;
  };
  const du = draftUi(name === "edit-stops" ? base : null);
  switch (name) {
    case "startup":
    case "service-down":
      return withBar(startupView(co));
    case "unlock":
      return withBar(unlockView(co, coreSession, { ...du, pinDriverId: "demo_driver_001", pin: "12" }, draftCtl));
    case "unlock-shift-ended":
    case "unlock-shift-ended-unanswered":
    case "unlock-shift-ended-unsent":
    case "unlock-shift-ended-not-sent":
    case "unlock-shift-ended-resend":
    case "unlock-shift-ended-refused":
    case "unlock-shift-withdrawn":
      return withBar(unlockView(co, { ...coreSession, drivers: [] }, { ...du, pin: "1234" }, draftCtl));
    case "unlock-shift-ended-confirmed":
      return withBar(unlockView(co, { ...coreSession, drivers: [] }, { ...du, endingRunId: RUN }, draftCtl));
    case "dashboard-map-no-trip":
    case "dashboard-map-no-trip-no-gps":
    case "dashboard-map-loading":
    case "dashboard-long-trip-disabled-roster":
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {}, homeControls(co), galleryMap));
    case "dashboard-long-trip-identity":
    case "dashboard-map-no-gps":
    case "dashboard-map-shift-ended":
      // No map answer yet: the placeholder, not a drawn map.
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {}, homeControls(co), { data: null, receivedAt: 0, error: null }));
    case "dashboard-map-denied":
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {}, homeControls(co),
        { data: null, receivedAt: 0, error: "Driver access is unavailable. Unlock again.", denied: true }));
    case "dashboard-no-shift":
      return withBar(dashboardView(co, coreNav, homePlan(co, 0), () => {}, homeControls(co), { data: null, receivedAt: 0, error: null }));
    case "dashboard-shift-ended":
    case "dashboard-shift-withdrawn":
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {}, homeControls(co), { data: null, receivedAt: 0, error: null }));
    case "dashboard-last-trip-issue":
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {}, homeControls(co), galleryMap));
    case "dashboard":
    case "dashboard-recording":
    case "dashboard-locked":
    case "dashboard-active":
    case "dashboard-long-labels":
    case "dashboard-long-stale":
      return withBar(dashboardView(co, coreNav, homePlan(co, coreSession.drivers.length), () => {},
        [...homeControls(co), ...(name.startsWith("dashboard-active") || name.startsWith("dashboard-long") ? [h("div", { class: "banner lv-warn" }, "A change is waiting to send.")] : [])], name.startsWith("dashboard-long") ? {
        ...galleryMap, data: { ...galleryMap.data!, routeStale: name === "dashboard-long-stale", routeMap: { ...galleryMap.data!.routeMap!, routeLabel: "Route 24 · Maple Grove Morning pickup (fictional)" },
          stops: galleryMap.data!.stops.map((stop) => ({ ...stop, label: "Maple Grove Community Center (fictional stop)" })) }
      } : galleryMap));
    case "record-new":
      return withBar(newRecordingView(co, { ...du, name: "Maple Loop" }, draftCtl));
    case "recording":
      return withBar(recordingView(co, du, draftCtl, NOW));
    case "edit-stops":
      return withBar(editStopsView(co, du, draftCtl));
    case "preflight-recording":
    case "preflight":
    case "preflight-shift-short":
      return withBar(preflightView(co, coreSession, { ...du, routeVersionId: "demo_route_version_003" }, draftCtl));
    case "end-confirm-refused":
    case "end-confirm-waiting":
    case "end-confirm":
    case "end-long-trip-identity":
    case "end-confirm-details":
      return withBar(endConfirmView(co, { ...du, reviewTripDelivery: name === "end-confirm-details" }, draftCtl));
    case "summary-unknown":
    case "summary":
      return withBar(summaryView(co, du, draftCtl));
    case "offline":
      return withBar(offlineView(co, coreNav));
    default:
      return withBar(drivingView(co, coreNav, [shiftEndingNotice(co)], galleryMap));
  }
};

const buildView = (): HTMLElement => name in coreObserved
  ? coreScreen()
  : name.startsWith("diagnostics")
  ? diagnostics()
  : name.startsWith("stop") || name.startsWith("report")
  ? stopScreen()
  : name.startsWith("review")
  ? reviewState()
  : name === "dashboard-changes"
  ? dashboard()
  : name === "dashboard-cancelled"
  ? cancelledDashboard()
  : name === "summary-cancelled"
  ? cancelledSummary(cancelledO)
  : name === "summary-cancelled-after-end"
  ? cancelledSummary(cancelledAfterEndO)
  : name.startsWith("storage-")
  ? storageScreen(name.includes("warning") ? "warning" : "critical", name.includes("unknown-disk"))
  : name.startsWith("qr")
  ? qrView(name === "qr-long-trip-identity" ? { ...o, snapshot: { ...o.snapshot!, run: longTrip } } : o, ui, noop, NOW, "Route 17 Morning")
  : name.startsWith("roster")
    ? rosterView(ui, noop, NOW)
    : name === "correction"
      ? correctionView(o, ui, noop)
      : detailView(ui, noop, "Route 17 Morning");
function renderGallery(): void {
  const view = buildView();
  const home = name.startsWith("dashboard"), settings = name.startsWith("diagnostics") || name === "offline";
  const routes = name === "review-library", report = name.startsWith("report-");
  const co = name in coreObserved ? coreObserved[name]!() : report ? stopObservation() : o;
  const shell = view.matches(".gallery-shell") ? view : view.matches("main")
    ? h("div", { class: "gallery-shell" }, statusBar(co, coreNav, NOW), view)
    : view;
  shell.classList.add("gallery-shell");
  if (home || settings || routes || report) {
    shell.classList.add("has-navigation");
    if (!shell.querySelector(".bottom-nav")) shell.append(navigation(co, settings ? "D21" : routes ? "D06" : report ? "D20" : "D05", coreNav));
  }
  paginateLists(shell, name, renderGallery);
  document.getElementById("app")?.replaceChildren(shell);
  // The map-placeholder states have no map answer yet; every other core state draws the sample map.
  if (name in coreObserved && !name.startsWith("dashboard-map-")) mountLiveMap(shell, co, galleryMap, performance.now());
  document.body.dataset.ready = "true";
}
renderGallery();

export const GALLERY_STATES = [
  ...Object.keys(coreObserved),
  ...Object.keys(states),
  ...Object.keys(drafts),
  "review-library",
  "diagnostics-measured",
  "diagnostics-unavailable",
  "dashboard-cancelled",
  "summary-cancelled",
  "summary-cancelled-after-end",
  ...Object.keys(stopStates),
  ...Object.keys(reportStates),
];
