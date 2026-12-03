/**
 * Development-only staff data: fictional routes, drafts, devices, and
 * drivers held in memory, with the server's review rules mirrored loosely so
 * every page state can be seen in a browser. Imported only behind
 * `import.meta.env.DEV`. The real rules live in apps/backend/convex/routes.ts.
 */
import { isValidTimeZone, STAFF_INVENTORY_PAGE_SIZE } from "@itssb/contracts";
import type {
  DriverGrantSummary,
  MaintenanceWindow,
  StaffInvitationSummary,
  StaffAccessMember,
  ServiceDay,
  DeviceSummary,
  DraftDetail,
  DriverSummary,
  EligibleStop,
  RouteCheck,
  RouteSummary,
  SchoolTransportContact,
  RunAttendanceStudent,
} from "@itssb/contracts";
import { demoSchoolTransportContact, myRouteReady } from "@itssb/contracts/fixtures";
import type { StaffActionName, StaffArgs, StaffMutationName, StaffQueryName, StaffSource } from "../staff/source";
import { enrollmentAct, enrollmentAnswer, enrollmentFixtureState, enrollmentMutate } from "./enrollmentStaffFixtures";

export const STAFF_VARIANTS = ["staff", "staff-review-lost", "staff-empty", "staff-denied", "staff-error", "staff-loading", "staff-correction-lost", "staff-correction-conflict", "staff-correction-ended", "staff-correction-denied", "staff-migration-trip", "staff-busy"] as const;
export type StaffVariant = (typeof STAFF_VARIANTS)[number];

const MIN = 60_000;

const BUSY_FIRST = ["Avery", "Blake", "Cameron", "Dakota", "Emerson", "Finley", "Harper", "Indigo", "Jules", "Kendall", "Logan", "Morgan", "Parker", "Quinn", "Rowan"];
const BUSY_LAST = ["Example", "Sample", "Fictional", "Placeholder"];
const BUSY_STOPS: EligibleStop[] = [
  { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, instructions: "North corner" },
  { stopId: "demo_stop_002", label: "Maple Court", sequence: 1, instructions: null },
  { stopId: "demo_stop_003", label: "Cedar Park", sequence: 2, instructions: null },
  { stopId: "demo_stop_004", label: "Willow Lane", sequence: 3, instructions: null },
];

/**
 * `staff-busy`: a running trip with 60 fictional riders and longer review
 * queues (14 waiting enrollment requests, so a second page, and 5 guardian
 * link requests). Fictional people and places only.
 */
function addBusyWork(state: ReturnType<typeof enrollmentFixtureState>) {
  const now = Date.now();
  const names = BUSY_LAST.flatMap(last => BUSY_FIRST.map(first => `${first} ${last}`)).toSorted((a, b) => a.localeCompare(b));
  const riders = names.map((name, i): RunAttendanceStudent => {
    const n = String(i + 1).padStart(2, "0");
    const kind = i % 10;
    const at = now - (16 - (i % 12)) * MIN;
    const original = { checkInId: `demo_busy_check_in_${n}`, status: "boarded" as const, source: kind === 2 || kind === 5 ? "staff_recorded" as const : "student_qr_claim" as const, recordedAtMs: at, receivedAtMs: at };
    const corrected = { checkInId: `demo_busy_check_in_${n}_corrected`, status: "not_boarded" as const, source: "staff_correction" as const, recordedAtMs: at + 2 * MIN, receivedAtMs: at + 2 * MIN };
    const nothing = kind === 0 || kind === 3 || kind === 6 || kind === 9;
    return {
      assignmentId: `demo_busy_assignment_${n}`,
      studentDisplayName: name,
      stopLabel: BUSY_STOPS[i % BUSY_STOPS.length]!.label,
      seatLabel: i % 6 === 0 ? `${Math.floor(i / 6) + 1}B` : null,
      driverNote: i === 7 ? "Uses the front seat." : null,
      current: nothing ? null : kind === 8 ? corrected : original,
      history: nothing ? [] : [
        { ...original, recordedByName: original.source === "staff_recorded" ? "Dana Driver" : name, reason: null },
        ...(kind === 8 ? [{ ...corrected, recordedByName: "Dana Driver", reason: "Scanned at the stop but stayed home." }] : []),
      ],
    };
  });
  state.attendance.set("demo_run_004", riders);
  state.runs.unshift({ runId: "demo_run_004", routeLabel: "Route 22 Morning", busLabel: "Bus 40", state: "active",
    startedAtMs: now - 18 * MIN, endedAtMs: null, expectedRosterAvailable: true, assignedCount: riders.length,
    boardedCount: riders.filter(r => r.current?.status === "boarded").length });
  for (let i = 0; i < 12; i++) {
    const name = `${BUSY_FIRST[(i * 4) % BUSY_FIRST.length]} ${BUSY_LAST[(i + 1) % BUSY_LAST.length]}`;
    const guardian = i % 3 !== 1;
    state.requests.push({
      ...(i % 4 === 3 ? {} : { relationship: guardian ? "guardian" as const : "student" as const,
        applicantName: guardian ? `${BUSY_FIRST[(i + 5) % BUSY_FIRST.length]} Guardian` : name,
        applicantAccount: { displayName: guardian ? `${BUSY_FIRST[(i + 5) % BUSY_FIRST.length]} Guardian` : name, verifiedEmail: `family.${i + 1}@example.invalid` } }),
      enrollmentRequestId: `demo_busy_enrollment_request_${String(i + 1).padStart(2, "0")}`,
      routeId: i % 2 ? "demo_route_004" : "demo_route_017",
      routeLabel: i % 2 ? "Route 4 Afternoon" : "Route 17 Morning",
      direction: i % 2 ? "from_school" : "to_school",
      studentName: name,
      address: `${20 + i} Fictional Lane, Exampletown`,
      note: i === 2 ? "Twins: a second request follows." : null,
      requestedStopId: i % 3 === 2 ? null : BUSY_STOPS[i % 3]!.stopId,
      requestedStopLabel: i % 3 === 2 ? null : BUSY_STOPS[i % 3]!.label,
      eligibleStops: BUSY_STOPS.slice(0, 3),
      status: "pending",
      submittedAtMs: now - (50 + 9 * i) * MIN,
      decidedAtMs: null, reviewerName: null, decisionReason: null, assignmentId: null,
    });
  }
  riders.slice(0, 4).forEach((rider, i) => state.links.push({
    linkRequestId: `demo_busy_link_request_${i + 1}`,
    guardianName: `${BUSY_FIRST[(i + 9) % BUSY_FIRST.length]} Guardian`,
    ...(i === 3 ? {} : { applicantAccount: { displayName: `${BUSY_FIRST[(i + 9) % BUSY_FIRST.length]} Guardian`, verifiedEmail: `guardian.${i + 1}@example.invalid` } }),
    studentId: `demo_busy_student_${i + 1}`,
    studentDisplayName: rider.studentDisplayName,
    status: "pending",
    submittedAtMs: now - (30 + 11 * i) * MIN,
    decidedAtMs: null, reviewerName: null, decisionReason: null,
  }));
}
const basePath = myRouteReady.status === "ready" ? myRouteReady.path : [];

function shifted(dLat: number, dLon: number) {
  return basePath.map((p) => ({ latitude: p.latitude + dLat, longitude: p.longitude + dLon }));
}

function draft(
  partial: Partial<DraftDetail> & Pick<DraftDetail, "draftId" | "label" | "path" | "stops" | "checks">,
): DraftDetail {
  return {
    routeId: null,
    direction: "to_school",
    status: "submitted",
    submittedAtMs: Date.now() - 40 * MIN,
    pointCount: partial.path.length,
    stopCount: partial.stops.length,
    reviewedAtMs: null,
    reviewerName: null,
    decisionReason: null,
    approvedVersionId: null,
    ...partial,
  };
}

const gapWarning: RouteCheck = {
  code: "path_gap",
  severity: "warning",
  message: "1 gap longer than 100 m in the recording.",
};
const gpsLost: RouteCheck = {
  code: "gap_in_recording",
  severity: "warning",
  message: "GPS was lost 1 time while recording. The dashed line is not measured travel; check the road there.",
};
const noStops: RouteCheck = { code: "no_stops", severity: "blocking", message: "The route has no stops." };

// Stops sit 60 recorded points (about 1 km) apart along the path. Adjacent
// points are metres apart, so their pins would be drawn over one another.
const STOP_SPACING = 60;

function stops(label: string, i: number) {
  const p = basePath[Math.min(i * STOP_SPACING, basePath.length - 1)] ?? { latitude: 34.1, longitude: -83.98 };
  return { sequence: i, label, latitude: p.latitude, longitude: p.longitude, instructions: i === 0 ? "Wait on the north corner." : null };
}

const env = (body: object) => ({ schemaVersion: 1, serverNowMs: Date.now(), ...body });
const refuse = (code: string, message: string) => env({ status: "refused", code, message });

function initialState(variant: StaffVariant) {
  const now = Date.now();
  if (variant === "staff-empty") {
    return { routes: [] as RouteSummary[], drafts: [] as DraftDetail[], devices: [] as DeviceSummary[], drivers: [] as DriverSummary[], assigned: new Set<string>() };
  }
  const routes: RouteSummary[] = [
    {
      routeId: "demo_route_017",
      label: "Route 17 Morning",
      direction: "to_school",
      currentVersion: {
        routeVersionId: "demo_route_version_003",
        versionNumber: 3,
        approvedAtMs: now - 6 * 24 * 60 * MIN,
        approvedByName: "Riley Staff",
        effectiveFromMs: now - 6 * 24 * 60 * MIN,
        stopCount: 6,
      },
    },
    {
      routeId: "demo_route_004",
      label: "Route 4 Afternoon",
      direction: "from_school",
      currentVersion: {
        routeVersionId: "demo_route_version_010",
        versionNumber: 1,
        approvedAtMs: now - 2 * 24 * 60 * MIN,
        approvedByName: "Riley Staff",
        effectiveFromMs: now - 2 * 24 * 60 * MIN,
        stopCount: 4,
      },
    },
  ];
  const drafts: DraftDetail[] = [
    draft({
      draftId: "demo_draft_009",
      label: "Route 9 Morning",
      // GPS lost for a stretch: the points between were never recorded.
      path: [...shifted(0.004, -0.006).slice(0, 140), ...shifted(0.004, -0.006).slice(200)],
      gapBeforeIndexes: [140],
      stops: ["Birch & 2nd", "Cedar Park", "Elm Court"].map(stops).map((s) => ({ ...s, latitude: s.latitude + 0.004, longitude: s.longitude - 0.006 })),
      checks: [gpsLost],
    }),
    draft({
      draftId: "demo_draft_017",
      routeId: "demo_route_017",
      label: "Route 17 Morning",
      // A long recording interval without a receiver-loss flag is still unknown travel.
      path: [...shifted(0, 0).slice(0, 140), ...shifted(0, 0).slice(200)],
      stops: ["Oak & Pine", "Maple & 3rd"].map(stops),
      checks: [gapWarning],
      currentApprovedVersion: {
        routeVersionId: "demo_route_version_003", label: "Route 17 Morning", versionNumber: 3,
        approvedAtMs: now - 6 * 24 * 60 * MIN,
        path: shifted(0.001, 0.001),
        stops: ["Original Oak stop", "Original Maple stop"].map(stops).map(s => ({ ...s, latitude: s.latitude + 0.001, longitude: s.longitude + 0.001 })),
      },
      submittedAtMs: now - 3 * 60 * MIN,
    }),
    draft({
      draftId: "demo_draft_021",
      label: "Route 21 Afternoon",
      direction: "from_school",
      path: shifted(-0.003, 0.004),
      stops: [],
      checks: [noStops],
      submittedAtMs: now - 26 * 60 * MIN,
    }),
    draft({
      draftId: "demo_draft_004",
      routeId: "demo_route_004",
      label: "Route 4 Afternoon",
      direction: "from_school",
      path: shifted(0.002, 0.002),
      stops: ["Willow Lane"].map(stops),
      checks: [],
      status: "rejected",
      reviewedAtMs: now - 2 * 24 * 60 * MIN,
      reviewerName: "Riley Staff",
      decisionReason: "Stop is on the wrong side of the road for afternoon drop-off.",
    }),
  ];
  const devices: DeviceSummary[] = [
    {
      deviceId: "demo_device_001",
      label: "Bench Pi",
      busLabel: "Bus 12",
      revoked: false,
      activeRun: { runId: "demo_run_001", routeLabel: "Route 17 Morning", startedAtMs: now - 22 * MIN },
      lastContactAtMs: now - 8_000,
    },
    {
      deviceId: "demo_device_002",
      label: "Pi in Bus 7",
      busLabel: "Bus 7",
      revoked: false,
      activeRun: { runId: "demo_run_002", routeLabel: "Route 4 Afternoon", startedAtMs: now - 40 * MIN },
      lastContactAtMs: now - 6 * MIN,
    },
    { deviceId: "demo_device_003", label: "Spare Pi", busLabel: null, revoked: false, activeRun: null, lastContactAtMs: null },
    { deviceId: "demo_device_004", label: "Old Pi", busLabel: "Bus 3", revoked: true, activeRun: null, lastContactAtMs: null },
  ];
  const drivers: DriverSummary[] = [
    { userId: "demo_user_021", displayName: "Dana Driver" },
    { userId: "demo_user_022", displayName: "Morgan Driver" },
  ];
  // Route 17's current version has assigned students, as in the server rule.
  return { routes, drafts, devices, drivers, assigned: new Set(["demo_route_017"]) };
}

export function staffFixtureSource(variant: StaffVariant, accessAnswerLost = false): StaffSource {
  let schoolContact: SchoolTransportContact | null = variant === "staff-empty" ? null : demoSchoolTransportContact;
  let serviceTimezone: string | null = variant === "staff-empty" ? null : "America/New_York";
  const state = initialState(variant);
  const enrollment = enrollmentFixtureState(variant === "staff-empty");
  if (variant === "staff-busy") addBusyWork(enrollment);
  const dayMs = 24 * 60 * 60_000;
  const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * dayMs).toISOString().slice(0, 10);
  const days: ServiceDay[] =
    variant === "staff"
      ? [
          // A past day: kept as announced, offered read-only.
          { serviceDate: isoDay(-4), timezone: "America/New_York", status: "no_service", lateStartMinutes: null, notice: "Snow day: no buses", setByName: "Riley Staff", setAtMs: Date.now() - 6 * dayMs },
          { serviceDate: isoDay(3), timezone: "America/New_York", status: "late_start", lateStartMinutes: 120, notice: "Two-hour delay for the teacher workshop", setByName: "Riley Staff", setAtMs: Date.now() - dayMs },
          { serviceDate: isoDay(9), timezone: "America/New_York", status: "no_service", lateStartMinutes: null, notice: "No buses: Thanksgiving break", setByName: "Riley Staff", setAtMs: Date.now() - 2 * dayMs },
        ]
      : [];
  const windows: MaintenanceWindow[] =
    variant === "staff"
      ? [{ windowId: "demo_window_001", deviceId: "demo_device_003", deviceLabel: "Spare Pi", startsAtMs: Date.now() + 20 * 60 * 60_000, endsAtMs: Date.now() + 22 * 60 * 60_000, reason: "Software update", scheduledByName: "Riley Staff" }]
      : [];
  const grants: DriverGrantSummary[] =
    variant === "staff"
      ? [
          {
            grantId: "demo_grant_001",
            driverUserId: "demo_user_021",
            deviceId: "demo_device_001",
            deviceLabel: "Bench Pi",
            routeVersions: [{ routeVersionId: "demo_route_version_003", label: "Route 17 Morning" }],
            issuedAtMs: Date.now() - 3 * 60 * 60_000,
            expiresAtMs: Date.now() + 9 * 60 * 60_000,
            issuedByName: "Riley Staff",
          },
        ]
      : [];
  const staffInvitations: StaffInvitationSummary[] =
    variant === "staff"
      ? [
          { invitationId: "demo_staff_inv_002", displayName: "Jamie Staff", issuedAtMs: Date.now() - 2 * 60 * 60_000, issuedByName: "Riley Staff", expiresAtMs: Date.now() + 2 * dayMs, revoked: false, usedAtMs: null },
          { invitationId: "demo_staff_inv_001", displayName: "Casey Staff", issuedAtMs: Date.now() - 5 * dayMs, issuedByName: "Riley Staff", expiresAtMs: Date.now() - 2 * dayMs, revoked: false, usedAtMs: Date.now() - 4 * dayMs },
        ]
      : [];
  const members: StaffAccessMember[] = [
    { userId: "demo_staff_riley", displayName: "Riley Staff", access: "active", capability: "all_staff_operations", isCurrentUser: true, lastChange: null },
    ...(variant === "staff" ? [
      { userId: "demo_staff_casey", displayName: "Casey Staff", access: "active" as const, capability: "all_staff_operations" as const, isCurrentUser: false, lastChange: null },
      { userId: "demo_staff_jordan", displayName: "Jordan Staff", access: "inactive" as const, capability: "all_staff_operations" as const, isCurrentUser: false,
        lastChange: { access: "inactive" as const, actorName: "Riley Staff", atMs: Date.now() - dayMs, reason: "Assignment ended", source: "staff_web" as const } },
    ] : []),
  ];
  const studentReceipts = new Map<string, { payload: string; result: unknown }>();
  const changedStops = new Map<string, string>();

  function stopChangeChoice(assignmentId: string | undefined) {
    const student = enrollment.students.find(s => s.assignments.some(a => a.assignmentId === assignmentId));
    const assignment = student?.assignments.find(a => a.assignmentId === assignmentId);
    const route = state.routes.find(r => r.label === assignment?.routeLabel);
    if (!student || !assignment || assignment.status !== "approved" || !route?.currentVersion) return null;
    const originalLabel = changedStops.get(assignment.assignmentId) ?? assignment.stopLabel;
    const original = { stopId: "fictional-original-stop", label: originalLabel, sequence: 0, instructions: null };
    const alternate = { stopId: "fictional-library-stop", label: "Library Corner", sequence: 1, instructions: null };
    return {
      student, assignment, routeVersionId: route.currentVersion.routeVersionId, originalLabel,
      currentStopId: assignment.stopLabel === alternate.label ? alternate.stopId : original.stopId,
      stops: [original, alternate],
    };
  }
  const accessReceipts = new Map<string, { payload: string; result: unknown }>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of listeners) l();
  };

  function answer(name: StaffQueryName, args: Record<string, string>): unknown {
    if (variant === "staff-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
    switch (name) {
      case "students:page": {
        const term = args.text?.trim().toLowerCase();
        const matches = term ? enrollment.students.filter(s => s.displayName.toLowerCase().includes(term)) : enrollment.students;
        const offset = Number(args.cursor ?? 0);
        return env({ status: "ready", students: matches.slice(offset, offset + 25),
          nextCursor: offset + 25 < matches.length ? String(offset + 25) : null });
      }
      case "students:search": {
        const matches = (args.text?.trim().length ?? 0) >= 2 ? enrollment.students.filter(s => s.displayName.toLowerCase().includes(args.text!.trim().toLowerCase())) : [];
        return env({ status: "ready", students: matches.slice(0, 20), hasMore: matches.length > 20 });
      }
      case "students:get": {
        const student = enrollment.students.find(s => s.studentId === args.studentId);
        return student ? env({ status: "ready", student }) : env({ status: "not_found" });
      }
      case "students:stopChangeOptions": {
        const choice = stopChangeChoice(args.assignmentId);
        return choice ? env({ status: "ready", routeVersionId: choice.routeVersionId,
          currentStopId: choice.currentStopId, stops: choice.stops }) : env({ status: "not_found" });
      }
      case "students:assignmentOptions": {
        const route = state.routes.find(r => r.routeId === args.routeId);
        return route?.currentVersion ? env({ status: "ready", routeVersionId: route.currentVersion.routeVersionId,
          stops: [{ stopId: `student-stop-${route.routeId}`, label: route.direction === "to_school" ? "Maple Court" : "Cedar Park", sequence: 0, instructions: null }] }) : env({ status: "not_found" });
      }
      case "routes:list":
        return env({ status: "ready", routes: state.routes });
      case "routes:page": {
        const text = args.text?.trim().toLowerCase() ?? "";
        const offset = Number(args.cursor ?? 0);
        const matches = state.routes.filter(route => route.label.toLowerCase().includes(text))
          .toSorted((first, second) => first.label.localeCompare(second.label));
        const end = offset + STAFF_INVENTORY_PAGE_SIZE;
        return env({ status: "ready", routes: matches.slice(offset, end), nextCursor: end < matches.length ? String(end) : null });
      }
      case "checkIns:tripRouteChoices": {
        const versions = state.routes.flatMap(route => route.currentVersion ? [{
          routeVersionId: route.currentVersion.routeVersionId, label: route.label,
          direction: route.direction, versionNumber: route.currentVersion.versionNumber ?? undefined,
        }] : []);
        const choices = [...versions, ...(variant === "staff-empty" ? [] : [
          { routeVersionId: "demo_route_version_unrecorded", label: "Route 4 Afternoon" },
        ])];
        const text = args.text?.trim().toLowerCase();
        const matches = text ? choices.filter(choice => choice.label.toLowerCase().includes(text)) : choices;
        const offset = Number(args.cursor ?? 0);
        return env({ status: "ready", versions: matches.slice(offset, offset + 10),
          nextCursor: offset + 10 < matches.length ? String(offset + 10) : null });
      }
      case "routes:pageDrafts": {
        const offset = Number(args.cursor ?? 0);
        const drafts = state.drafts.filter(draft => draft.status === args.status)
          .toSorted((first, second) => second.submittedAtMs - first.submittedAtMs);
        const end = offset + STAFF_INVENTORY_PAGE_SIZE;
        return env({ status: "ready", drafts: drafts.slice(offset, end), nextCursor: end < drafts.length ? String(end) : null });
      }
      case "routes:listDrafts": {
        const summaries = state.drafts.map(({ path: _p, stops: _s, checks: _c, currentApprovedVersion: _v, ...summary }) => summary);
        return env({
          status: "ready",
          drafts: [...summaries.filter((d) => d.status === "submitted"), ...summaries.filter((d) => d.status !== "submitted")],
        });
      }
      case "routes:getDraft": {
        const found = state.drafts.find((d) => d.draftId === args.draftId);
        return found ? env({ status: "ready", draft: found }) : env({ status: "not_found" });
      }
      case "routeMigrations:plan": {
        // Mirrors apps/backend/convex/routeMigrations.ts: only a submitted revision of a route with enrolled children.
        const found = state.drafts.find((d) => d.draftId === args.draftId);
        if (!found) return env({ status: "not_applicable", reason: "not_found" });
        if (found.status !== "submitted") return env({ status: "not_applicable", reason: "already_decided" });
        if (!found.routeId || !state.assigned.has(found.routeId)) return env({ status: "not_applicable", reason: found.routeId ? "no_assignments" : "not_a_revision" });
        const route = state.routes.find((r) => r.routeId === found.routeId);
        return env({
          status: "ready", draftId: found.draftId, routeId: found.routeId, routeLabel: route?.label ?? found.label,
          currentVersionId: route?.currentVersion?.routeVersionId ?? "demo_route_version_003", currentVersionNumber: route?.currentVersion?.versionNumber ?? 3,
          stops: [
            { stopId: "demo_stop_001", label: "Oak & Pine", sequence: 0, suggestedSequence: 0,
              students: [{ assignmentId: "demo_assignment_001", studentDisplayName: "Sam Example" }, { assignmentId: "demo_assignment_005", studentDisplayName: "Jamie Example" }] },
            { stopId: "demo_stop_002", label: "Maple Court", sequence: 1, suggestedSequence: null,
              students: [{ assignmentId: "demo_assignment_002", studentDisplayName: "Blake Example" }] },
          ],
          newStops: found.stops.map((s) => ({ sequence: s.sequence, label: s.label })),
          activeRunId: variant === "staff-migration-trip" ? "demo_run_001" : null,
          shiftsNamingCurrentVersion: 1,
        });
      }
      case "fleet:listDevices":
        return env({ status: "ready", devices: state.devices });
      case "fleet:listDrivers":
        return env({ status: "ready", drivers: state.drivers });
      case "fleet:diagnostics":
        return env({
          status: "ready",
          deployment: { release: "2026.11.27-0f1c2d3", environment: "development", contractSchemaVersion: 1 },
          retention: {
            rawGpsDays: 30,
            lastSweepAtMs: variant === "staff-empty" ? null : Date.now() - 6 * 60 * 60_000,
            lastSweepDeleted: variant === "staff-empty" ? null : "telemetry:1440,live:2",
          },
          devices: state.devices.map((d, i) => ({
            deviceId: d.deviceId,
            label: d.label,
            busLabel: d.busLabel,
            revoked: d.revoked,
            activeRunId: d.activeRun?.runId ?? null,
            lastContactAtMs: d.lastContactAtMs,
            softwareVersion: d.lastContactAtMs === null ? null : "0.1.0",
            pendingCount: d.lastContactAtMs === null ? null : i === 1 ? 37 : 0,
            oldestPendingCapturedAtMs: i === 1 ? Date.now() - 7 * 60_000 : null,
            lastRun: d.activeRun
              ? { runId: d.activeRun.runId, state: "active", endedAtMs: null }
              : i === 2
                ? { runId: "demo_run_031", state: "completed", endedAtMs: Date.now() - 26 * 60 * 60_000 }
                : null,
            // A measuring Pi, one that cannot read some values, and older software.
            metrics:
              d.lastContactAtMs === null
                ? null
                : i === 0
                  ? {
                      receivedAtMs: d.lastContactAtMs,
                      uploadConsecutiveFailures: 0,
                      uploadRetriesSinceStart: 4,
                      lastUploadErrorClass: "http_503",
                      processRssBytes: 41_900_000,
                      memAvailableBytes: 1_204_000_000,
                      cpuTemperatureC: 51.2,
                      databaseBytes: 3_150_000,
                    }
                  : i === 1
                    ? {
                        receivedAtMs: d.lastContactAtMs,
                        uploadConsecutiveFailures: 3,
                        uploadRetriesSinceStart: 12,
                        lastUploadErrorClass: "OSError",
                        processRssBytes: null,
                        memAvailableBytes: null,
                        cpuTemperatureC: null,
                        databaseBytes: 18_400_000,
                      }
                    : null,
            lastRunReport: d.activeRun
              ? {
                  reportId: "demo_run_report_001",
                  runId: d.activeRun.runId,
                  category: "traffic",
                  expectedDelayMinutes: 10,
                  capturedAtMs: Date.now() - 6 * 60_000,
                  receivedAtMs: Date.now() - 6 * 60_000 + 900,
                  driverName: "Dana Driver",
                }
              : null,
          })),
          notifications:
            variant === "staff-empty"
              ? {
                  oldestWaitingCreatedAtMs: null,
                  waitingCount: 0,
                  windowMs: 24 * 60 * 60_000,
                  countsByState: {
                    pending: 0,
                    in_progress: 0,
                    provider_accepted: 0,
                    retryable_failure: 0,
                    permanent_failure: 0,
                    expired: 0,
                    cancelled: 0,
                  },
                  truncated: false,
                }
              : {
                  oldestWaitingCreatedAtMs: Date.now() - 4 * 60_000,
                  waitingCount: 2,
                  windowMs: 24 * 60 * 60_000,
                  countsByState: {
                    pending: 1,
                    in_progress: 0,
                    provider_accepted: 18,
                    retryable_failure: 1,
                    permanent_failure: 0,
                    expired: 2,
                    cancelled: 1,
                  },
                  truncated: false,
                },
        });
      case "fleet:listMaintenance":
        return env({ status: "ready", windows });
      case "driverGrants:listForStaff":
        return env({
          status: "ready",
          grants,
          routeVersions: state.routes.flatMap((r) =>
            r.currentVersion ? [{ routeVersionId: r.currentVersion.routeVersionId, label: r.label, versionNumber: r.currentVersion.versionNumber }] : [],
          ),
        });
      case "staffAccess:list":
        return env({ status: "ready", members });
      case "staffInvitations:list":
        return env({ status: "ready", invitations: staffInvitations });
      case "schoolContact:get":
        return env({ status: "ready", contact: schoolContact });
      case "calendar:listDays":
        return env({ status: "ready", serviceTimezone, days: days.toSorted((a, b) => a.serviceDate.localeCompare(b.serviceDate)) });
      default:
        return enrollmentAnswer(enrollment, name, args);
    }
  }


  function mutate(name: StaffMutationName, raw: StaffArgs): unknown {
    const args = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]));
    if (variant === "staff-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
    const d = state.drafts.find((x) => x.draftId === args.draftId);
    switch (name) {
      case "students:setFamilyLabel": {
        const student = enrollment.students.find(entry => entry.studentId === args.studentId);
        if (!student) return refuse("not_found", "Student unavailable.");
        const familyLabel = args.familyLabel?.trim() ?? "";
        const saved = student.familyLabel ?? "";
        const revision = student.familyLabelRevision ?? 0;
        const expected = Number(args.expectedFamilyLabelRevision);
        if (expected !== revision) {
          if (expected + 1 === revision && familyLabel === saved) return env({ status: "accepted" });
          return refuse("label_changed", "The saved label changed.");
        }
        if (familyLabel === saved) return env({ status: "accepted" });
        if (familyLabel) student.familyLabel = familyLabel;
        else delete student.familyLabel;
        student.familyLabelRevision = revision + 1;
        changed();
        return env({ status: "accepted" });
      }
      case "students:changeStop": {
        const payload = JSON.stringify([name, raw]);
        const prior = studentReceipts.get(args.requestId ?? "");
        if (prior) return prior.payload === payload ? prior.result : refuse("request_id_conflict", "Review the stop change again.");
        const choice = stopChangeChoice(args.assignmentId);
        if (!choice || choice.currentStopId !== args.expectedStopId || choice.routeVersionId !== args.routeVersionId) {
          return refuse("assignment_changed", "The student's stop changed. Review it before making another change.");
        }
        const next = choice.stops.find(stop => stop.stopId === args.stopId);
        if (!next || next.stopId === choice.currentStopId) return refuse("stop_not_eligible", "Choose a different approved stop.");
        changedStops.set(choice.assignment.assignmentId, choice.originalLabel);
        choice.assignment.stopLabel = next.label;
        const result = env({ status: "accepted", studentId: choice.student.studentId, assignmentId: choice.assignment.assignmentId });
        studentReceipts.set(args.requestId ?? "", { payload, result });
        changed();
        return result;
      }
      case "students:createAndAssign":
      case "students:assign": {
        const payload = JSON.stringify([name, raw]);
        const prior = studentReceipts.get(args.requestId ?? "");
        if (prior) return prior.payload === payload ? prior.result : refuse("request_id_conflict", "This request was already used with different details.");
        const route = state.routes.find(r => r.routeId === args.routeId);
        if (!route?.currentVersion || route.currentVersion.routeVersionId !== args.routeVersionId) return refuse("route_changed", "The approved route changed. Review it before starting a new request.");
        if (args.stopId !== `student-stop-${route.routeId}`) return refuse("stop_not_eligible", "Choose a current approved stop.");
        let student = enrollment.students.find(s => s.studentId === args.studentId);
        if (name === "students:createAndAssign") {
          student = { studentId: `demo-student-${studentReceipts.size}`, displayName: args.displayName ?? "Student", hasOwnAccount: false, assignments: [], guardians: [] };
          enrollment.students.push(student);
        }
        if (!student) return refuse("not_found", "That student record is no longer available.");
        if (student.assignments.some(a => a.status === "approved" && a.routeLabel === route.label)) return refuse("already_assigned", "This student already has this route.");
        const assignmentId = `demo-school-assignment-${studentReceipts.size}`;
        student.assignments.push({ assignmentId, routeLabel: route.label, direction: route.direction, stopLabel: route.direction === "to_school" ? "Maple Court" : "Cedar Park", status: "approved" });
        const result = env({ status: "accepted", studentId: student.studentId, assignmentId });
        studentReceipts.set(args.requestId ?? "", { payload, result });
        changed();
        return result;
      }
      case "routes:approveDraft": {
        if (!d) return refuse("not_found", "That draft doesn't exist.");
        if (d.status === "rejected") return refuse("already_decided", "This draft has already been decided.");
        if (d.checks.some((c) => c.severity === "blocking")) return refuse("blocking_checks", "Fix the blocking problems before approving.");
        if (d.routeId && state.assigned.has(d.routeId)) {
          return refuse(
            "route_has_assignments",
            "Students are assigned to the current version. Choose where they go, then approve with those stop changes.",
          );
        }
        if (d.status === "approved") return env({ status: "approved" });
        const existing = state.routes.find((r) => r.routeId === d.routeId);
        const versionNumber = (existing?.currentVersion?.versionNumber ?? 0) + 1;
        const routeVersionId = `demo_route_version_${d.draftId}`;
        const currentVersion = {
          routeVersionId,
          versionNumber,
          approvedAtMs: Date.now(),
          approvedByName: "Riley Staff",
          effectiveFromMs: Date.now(),
          stopCount: d.stops.length,
        };
        if (existing) existing.currentVersion = currentVersion;
        else state.routes.push({ routeId: `demo_route_${d.draftId}`, label: d.label, direction: d.direction, currentVersion });
        Object.assign(d, { status: "approved", reviewedAtMs: Date.now(), reviewerName: "Riley Staff", approvedVersionId: routeVersionId, decisionReason: args.reason ?? null });
        changed();
        return env({ status: "approved", routeVersionId, versionNumber });
      }
      case "routeMigrations:approveRevision": {
        if (!d) return refuse("not_found", "That draft doesn't exist.");
        if (d.status !== "submitted") return refuse("already_decided", "This draft has already been decided.");
        if (variant === "staff-migration-trip") return refuse("route_trip_active", "A trip is running on the current version and keeps it. Approve after that trip ends.");
        const mapping = Array.isArray(raw.stopMapping) ? (raw.stopMapping as { stopId: string; toSequence: number | null }[]) : [];
        const removed = mapping.filter((m) => m.toSequence === null).length;
        if (mapping.length !== 2 || mapping.some((m) => m.toSequence !== null && !d.stops.some((s) => s.sequence === m.toSequence))) {
          return refuse("assignment_mapping_required", "Choose one of the revision's stops for every enrolled stop.");
        }
        if (removed && !args.removalReason?.trim()) return refuse("reason_required", "Give a reason for removing children from this route.");
        const existing = state.routes.find((r) => r.routeId === d.routeId);
        const versionNumber = (existing?.currentVersion?.versionNumber ?? 0) + 1;
        const routeVersionId = `demo_route_version_${d.draftId}`;
        if (existing) existing.currentVersion = { routeVersionId, versionNumber, approvedAtMs: Date.now(), approvedByName: "Riley Staff", effectiveFromMs: Date.now(), stopCount: d.stops.length };
        Object.assign(d, { status: "approved", reviewedAtMs: Date.now(), reviewerName: "Riley Staff", approvedVersionId: routeVersionId, decisionReason: args.reviewReason?.trim() ?? null });
        changed();
        return env({ status: "approved", routeId: d.routeId, routeVersionId, versionNumber, moved: removed ? 2 : 3, removed: removed ? 1 : 0 });
      }
      case "routes:rejectDraft": {
        if (!d) return refuse("not_found", "That draft doesn't exist.");
        if (!args.reason?.trim()) return refuse("reason_required", "Say why the draft is rejected, so the driver can fix it.");
        if (d.status !== "submitted") return refuse("already_decided", "This draft has already been decided.");
        Object.assign(d, { status: "rejected", reviewedAtMs: Date.now(), reviewerName: "Riley Staff", decisionReason: args.reason.trim() });
        changed();
        return env({ status: "rejected" });
      }
      case "fleet:setBusLabel": {
        const device = state.devices.find((x) => x.deviceId === args.deviceId);
        if (!device) return refuse("not_found", "That device doesn't exist.");
        const label = args.busLabel?.trim() ?? "";
        if (!label || label.length > 40) return refuse("invalid_label", "Use 1 to 40 characters.");
        device.busLabel = label;
        changed();
        return env({ status: "ok" });
      }
      case "runOps:cancelRun":
      case "runOps:replaceDevice": {
        const device = state.devices.find((x) => x.activeRun?.runId === args.runId);
        if (!device) return refuse("not_active", "This run has already ended.");
        if (!args.reason?.trim()) return refuse("reason_required", "Say why, in 1 to 200 characters.");
        device.activeRun = null;
        changed();
        return env({ status: "ok" });
      }
      case "schoolContact:save":
        if (!args.officeName || (!args.phone && !args.email)) return refuse("missing_channel", "Enter an office name and contact.");
        schoolContact = { officeName: args.officeName, phone: args.phone || null, email: args.email || null, hours: args.hours || null };
        changed();
        return env({ status: "ok" });
      case "schoolContact:clear":
        schoolContact = null;
        changed();
        return env({ status: "ok" });
      case "calendar:setServiceTimezone": {
        if (typeof args.timezone !== "string" || /^[+-]/.test(args.timezone) || !isValidTimeZone(args.timezone)) return refuse("invalid_timezone", "Choose a named IANA time zone.");
        serviceTimezone = args.timezone;
        changed();
        return env({ status: "ok" });
      }
      case "calendar:setDay": {
        if (!serviceTimezone || args.timezone !== serviceTimezone) return refuse("invalid_timezone", "Configure and use the school's service time zone.");
        if (days.some((d) => d.serviceDate === args.serviceDate && d.timezone !== serviceTimezone)) return refuse("invalid_timezone", "Remove the existing exception explicitly before changing its zone.");
        if (!args.notice?.trim()) return refuse("notice_required", "Write the notice for families, 1 to 200 characters.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.serviceDate ?? "")) return refuse("invalid_date", "Use a real date (YYYY-MM-DD).");
        const i = days.findIndex((day) => day.serviceDate === args.serviceDate);
        if (i >= 0) days.splice(i, 1);
        days.push({
          serviceDate: args.serviceDate!,
          timezone: args.timezone ?? "America/New_York",
          status: args.status === "late_start" ? "late_start" : "no_service",
          lateStartMinutes: args.status === "late_start" ? Number(args.lateStartMinutes) : null,
          notice: args.notice.trim(),
          setByName: "Riley Staff",
          setAtMs: Date.now(),
        });
        changed();
        return env({ status: "ok" });
      }
      case "calendar:removeDay": {
        const i = days.findIndex((day) => day.serviceDate === args.serviceDate);
        if (i < 0) return refuse("not_found", "There is no entry for that date.");
        days.splice(i, 1);
        changed();
        return env({ status: "ok" });
      }
      case "fleet:scheduleMaintenance": {
        if (!args.reason?.trim()) return refuse("reason_required", "Say why, in 1 to 200 characters.");
        const device = state.devices.find((x) => x.deviceId === args.deviceId);
        if (!device || device.revoked) return refuse("device_unavailable", "That device doesn't exist or is revoked.");
        windows.push({
          windowId: `demo_window_${windows.length + 2}`,
          deviceId: device.deviceId,
          deviceLabel: device.label,
          startsAtMs: Number(args.startsAtMs),
          endsAtMs: Number(args.endsAtMs),
          reason: args.reason.trim(),
          scheduledByName: "Riley Staff",
        });
        changed();
        return env({ status: "ok" });
      }
      case "fleet:cancelMaintenance": {
        const i = windows.findIndex((w) => w.windowId === args.windowId);
        if (i < 0) return refuse("not_found", "That window doesn't exist.");
        windows.splice(i, 1);
        changed();
        return env({ status: "ok" });
      }
      case "fleet:addDriver": {
        const displayName = args.displayName?.trim() ?? "";
        if (!displayName || displayName.length > 80) return refuse("invalid_name", "Use 1 to 80 characters for the name.");
        const userId = `demo_user_new_${state.drivers.length + 1}`;
        state.drivers.push({ userId, displayName });
        changed();
        return env({ status: "created", userId });
      }
      case "driverGrants:revokeForStaff": {
        const i = grants.findIndex((g) => g.grantId === args.grantId);
        if (i < 0) return refuse("not_found", "That grant doesn't exist.");
        grants.splice(i, 1);
        changed();
        return env({ status: "ok" });
      }
      case "staffAccess:set": {
        const payload = JSON.stringify(raw);
        const previous = accessReceipts.get(args.requestId!);
        if (previous) return previous.payload === payload ? previous.result : refuse("request_id_conflict", "Start a new confirmed change.");
        const member = members.find((m) => m.userId === args.userId);
        if (!member) return refuse("not_found", "That staff account is unavailable.");
        if (!args.reason?.trim()) return refuse("reason_required", "Give a reason for this access change.");
        if (args.confirmationName !== member.displayName) return refuse("confirmation_required", "Type the staff member's full name to confirm.");
        if (args.access === "inactive" && members.filter((m) => m.access === "active").length <= 1) return refuse("last_active_staff", "Keep at least one active staff administrator.");
        member.access = args.access === "active" ? "active" : "inactive";
        member.lastChange = { access: member.access, actorName: "Riley Staff", atMs: Date.now(), reason: args.reason, source: "staff_web" };
        const result = env({ status: "ok" });
        accessReceipts.set(args.requestId!, { payload, result });
        changed();
        return result;
      }
      case "staffInvitations:revoke": {
        const inv = staffInvitations.find((x) => x.invitationId === args.invitationId);
        if (!inv) return refuse("not_found", "That invitation doesn't exist.");
        inv.revoked = true;
        changed();
        return env({ status: "ok" });
      }
      case "fleet:revokeDevice": {
        const device = state.devices.find((x) => x.deviceId === args.deviceId);
        if (!device) return refuse("not_found", "That device doesn't exist.");
        device.revoked = true;
        changed();
        return env({ status: "ok" });
      }
      default: {
        const result = enrollmentMutate(enrollment, name, args);
        changed();
        return result;
      }
    }
  }

  /** Fictional, obviously fake secrets: never a real credential. */
  let issuedCount = 0;
  const fakeSecret = () => `fixture0not0a0real0device0secret${String(++issuedCount).padStart(32, "0")}`;

  function act(name: StaffActionName, args: StaffArgs): unknown {
    if (variant === "staff-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
    switch (name) {
      case "fleet:provisionDevice": {
        const label = String(args.label ?? "").trim();
        if (!label || label.length > 80) return refuse("invalid_label", "Use 1 to 80 characters for the device name.");
        const deviceId = `demo_device_new_${state.devices.length + 1}`;
        state.devices.push({ deviceId, label, busLabel: String(args.busLabel ?? "").trim() || null, revoked: false, activeRun: null, lastContactAtMs: null });
        changed();
        return env({ status: "issued", deviceId, deviceSecret: fakeSecret() });
      }
      case "driverGrants:issueForDriver": {
        const driver = state.drivers.find((x) => x.userId === args.driverUserId);
        if (!driver) return refuse("driver_not_found", "That driver doesn't exist.");
        const device = state.devices.find((x) => x.deviceId === args.deviceId);
        if (!device || device.revoked) return refuse("device_unavailable", "That device doesn't exist or is revoked.");
        const ids = Array.isArray(args.routeVersionIds) ? args.routeVersionIds.filter((x): x is string => typeof x === "string") : [];
        const routeVersions = state.routes
          .filter((r) => r.currentVersion && ids.includes(r.currentVersion.routeVersionId))
          .map((r) => ({ routeVersionId: r.currentVersion!.routeVersionId, label: r.label }));
        if (routeVersions.length === 0 || routeVersions.length !== ids.length) {
          return refuse("route_version_unavailable", "A chosen route isn't approved for new runs. Reload and choose again.");
        }
        const expiresAtMs = Date.now() + Number(args.ttlMs);
        const grantId = `demo_grant_new_${grants.length + 2}`;
        grants.push({ grantId, driverUserId: driver.userId, deviceId: device.deviceId, deviceLabel: device.label, routeVersions, issuedAtMs: Date.now(), expiresAtMs, issuedByName: "Riley Staff" });
        changed();
        return env({ status: "issued", grantId, grant: fakeSecret(), expiresAtMs, driverUserId: driver.userId, driverName: driver.displayName, deviceId: device.deviceId, routeVersions });
      }
      case "staffInvitations:create": {
        const displayName = String(args.displayName ?? "").trim();
        if (!displayName) return refuse("invalid_name", "Use 1 to 80 characters for the name.");
        const expiresAtMs = Date.now() + Number(args.ttlMs);
        const invitationId = `demo_staff_inv_new_${staffInvitations.length + 1}`;
        staffInvitations.unshift({ invitationId, displayName, issuedAtMs: Date.now(), issuedByName: "Riley Staff", expiresAtMs, revoked: false, usedAtMs: null });
        changed();
        // Fictional and obviously fake; never a real code.
        return env({ status: "created", invitationId, token: "FAKE0STAFF0C0DE00000", expiresAtMs });
      }
      case "fleet:rotateDeviceCredential": {
        const device = state.devices.find((x) => x.deviceId === args.deviceId);
        if (!device) return refuse("not_found", "That device doesn't exist.");
        if (device.revoked) return refuse("revoked", "This device is revoked. Provision a new device instead.");
        return env({ status: "issued", deviceId: device.deviceId, deviceSecret: fakeSecret() });
      }
      default: {
        const result = enrollmentAct(enrollment, name, args as Record<string, string | number>);
        changed();
        return result;
      }
    }
  }

  let correctionAttempted = false;
  let reviewAttempted = false;
  return {
    serverTime: async () => Date.now(),
    act: async (name, args) => act(name, args),
    watch(name, args, onValue, onError) {
      if (variant === "staff-loading") return () => {};
      if (variant === "staff-error") {
        const t = setTimeout(() => onError(new Error("fixture: network unavailable")), 0);
        return () => clearTimeout(t);
      }
      const emit = () => onValue(structuredClone(answer(name, args)));
      const t = setTimeout(emit, 0);
      listeners.add(emit);
      return () => {
        clearTimeout(t);
        listeners.delete(emit);
      };
    },
    mutate: async (name, args) => {
      if (variant === "staff-review-lost" && !reviewAttempted && (name === "routes:approveDraft" || name === "routes:rejectDraft")) {
        reviewAttempted = true;
        throw new Error("Fictional unanswered route decision");
      }
      if (name === "checkIns:staffCorrect") {
        if (variant === "staff-correction-denied") return env({ status: "access_unavailable", reason: "not_permitted" });
        if (!correctionAttempted) {
          correctionAttempted = true;
          if (variant === "staff-correction-conflict") {
            enrollmentMutate(enrollment, name, { ...Object.fromEntries(Object.entries(args).map(([k, v]) => [k, String(v)])), requestId: "fictional-concurrent-correction", reason: "Another office update." });
            changed();
          }
          if (variant === "staff-correction-ended") {
            const trip = enrollment.runs.find((r) => r.runId === args.runId);
            if (trip) trip.state = "completed";
            changed();
          }
          if (variant === "staff-correction-lost") {
            mutate(name, args);
            throw new Error("Fictional lost response after commit");
          }
        }
      }
      const result = mutate(name, args);
      if (name === "staffAccess:set" && accessAnswerLost) {
        accessAnswerLost = false;
        throw new Error("fixture: access answer lost after commit");
      }
      return result;
    },
  };
}
