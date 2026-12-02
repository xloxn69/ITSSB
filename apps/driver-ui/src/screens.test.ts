import { describe, expect, it } from "vitest";
import {
  ACTIONS, type ActionId, actionAvailability, editBlocked, homePlan, lastTripNeedsReview, selectScreen, SHIFT_ENDED_REASON, shiftEndedTrip,
  unlockOfferedWhileStopped, unlockSubmitAllowed,
} from "./screens.js";
import type { CapabilitiesPart, DeviceSnapshot, EndedRun } from "./snapshot.js";
import { observed, snapshot } from "./testing.js";

const allCaps: CapabilitiesPart = {
  recordRoute: { available: true },
  startRoute: { available: true },
  showQr: { available: true },
  showStudents: { available: true },
};
const activeRun = { runId: "demo_run_001", state: "active" } as const;
const unlocked = { unlocked: true, driverName: "Demo Driver" };

function ready(overrides: Partial<DeviceSnapshot> = {}): DeviceSnapshot {
  return snapshot({
    capabilities: allCaps,
    session: unlocked,
    motion: { state: "stopped", parked: true },
    ...overrides,
  });
}

const ids: ActionId[] = ACTIONS.map((a) => a.id);

describe("dashboard actions", () => {
  it("keeps the four original actions, in order and wording", () => {
    expect(ACTIONS.map((a) => a.label)).toEqual(["Show QR Code", "Record Route", "Start Route", "Show Students"]);
  });

  it("all four work for an unlocked, parked driver with no run", () => {
    for (const id of ids) expect(actionAvailability(observed(ready()), id)).toEqual({ enabled: true, reason: null });
  });

  it("an older service that reports no capabilities disables everything", () => {
    for (const id of ids) expect(actionAvailability(observed(snapshot()), id).enabled).toBe(false);
  });

  it("passes the service's own reason through", () => {
    const s = ready({ capabilities: { ...allCaps, showQr: { available: false, reason: "QR service not set up." } } });
    expect(actionAvailability(observed(s), "showQr").reason).toBe("QR service not set up.");
  });

  it("cannot start a second run or record while a run is active", () => {
    const o = observed(ready({ run: activeRun }));
    expect(actionAvailability(o, "startRoute").reason).toBe("A run is already active.");
    expect(actionAvailability(o, "recordRoute").enabled).toBe(false);
  });

  it("needs an unlocked driver", () => {
    const o = observed(ready({ session: { unlocked: false } }));
    for (const id of ids) expect(actionAvailability(o, id).reason).toBe("Unlock with your driver PIN first.");
  });

  it("an unreachable service disables every action", () => {
    for (const id of ids) expect(actionAvailability(observed(ready(), 0, true), id).enabled).toBe(false);
  });
});

describe("moving-view lockout", () => {
  it("an active run that is moving forces the read-only driving view", () => {
    const o = observed(ready({ run: activeRun, motion: { state: "moving", parked: false } }));
    expect(selectScreen(o, null)).toBe("D13");
    expect(selectScreen(o, "D05")).toBe("D13");
    expect(selectScreen(o, "D21")).toBe("D13");
    expect(selectScreen(o, "D22")).toBe("D22");
  });

  it("unknown motion locks like moving, and never unlocks silently", () => {
    const unknown = observed(ready({ run: activeRun, motion: { state: "unknown", parked: false } }));
    expect(selectScreen(unknown, "D05")).toBe("D13");
    // An older service without motion data at all:
    const missing = observed(snapshot({ run: activeRun, capabilities: allCaps, session: unlocked }));
    expect(selectScreen(missing, "D05")).toBe("D13");
    for (const id of ids) expect(actionAvailability(missing, id).enabled).toBe(false);
  });

  it("a low speed without the driver's confirmed stop is not parked", () => {
    const o = observed(ready({ motion: { state: "stopped", parked: false } }));
    for (const id of ids) expect(actionAvailability(o, id).reason).toBe("Stop safely and confirm the bus is parked.");
  });

  it("a locked driver on a stopped bus mid-run can unlock, so the run can be parked and ended", () => {
    // After a lock or a service restart mid-run the session is locked; parking
    // needs an unlocked driver, so without this the bus was stuck on D13.
    const locked = { unlocked: false, driverName: null };
    const fix = (ageMs: number): DeviceSnapshot["gps"] => ({
      status: "valid",
      gpsd: "connected",
      receivers: 1,
      lastReportAgeMs: ageMs,
      lastValidFixAgeMs: ageMs,
      lastValidFixCapturedAtMs: 1_795_608_000_000 - ageMs,
    });
    const at = (ageMs: number, elapsedMs = 0, gps = fix(ageMs)) =>
      observed(ready({ run: activeRun, session: locked, gps, motion: { state: "stopped", parked: false } }), elapsedMs);
    const stopped = at(400);
    expect(unlockOfferedWhileStopped(stopped)).toBe(true);
    expect(selectScreen(stopped, "D04")).toBe("D04");
    expect(selectScreen(stopped, "D05")).toBe("D13");

    for (const state of ["moving", "unknown"] as const) {
      const o = observed(ready({ run: activeRun, session: locked, motion: { state, parked: false } }));
      expect(unlockOfferedWhileStopped(o)).toBe(false);
      expect(selectScreen(o, "D04")).toBe("D13");
    }
    // Already unlocked: the driver confirms parked instead.
    const open = observed(ready({ run: activeRun, motion: { state: "stopped", parked: false } }));
    expect(unlockOfferedWhileStopped(open)).toBe(false);
    // A stale snapshot is never trusted.
    expect(unlockOfferedWhileStopped(at(400, 10_000))).toBe(false);
    // Nor a stopped reading whose fix has aged past the device's 5 s limit,
    // counting the time since the snapshot (a stalled poll).
    expect(unlockOfferedWhileStopped(at(4_000, 1_000))).toBe(true);
    expect(unlockOfferedWhileStopped(at(4_000, 1_001))).toBe(false);
    expect(selectScreen(at(4_000, 1_001), "D04")).toBe("D13");
    expect(unlockOfferedWhileStopped(at(5_001))).toBe(false);
    // The same rule at the moment the PIN is submitted (render and tap differ).
    expect(unlockSubmitAllowed(at(4_000, 1_000))).toBe(true);
    expect(unlockSubmitAllowed(at(4_000, 1_001))).toBe(false);
    // No run, or parked: unlocking is unaffected.
    expect(unlockSubmitAllowed(observed(ready({ session: locked, motion: { state: "unknown", parked: false } })))).toBe(true);
    expect(unlockSubmitAllowed(observed(ready({ run: activeRun, session: locked })))).toBe(true);
    // No valid fix at all: never.
    expect(unlockOfferedWhileStopped(at(400, 0, { ...fix(400), status: "no_fix" as const }))).toBe(false);
  });

  it("parked with an active run opens the dashboard", () => {
    expect(selectScreen(observed(ready({ run: activeRun })), null)).toBe("D05");
  });

  it("parked is not trusted from a stale snapshot", () => {
    const o = observed(ready({ run: activeRun }), 10_000);
    expect(selectScreen(o, "D05")).toBe("D01");
  });
});

describe("startup", () => {
  it("shows the self-check until the service answers", () => {
    expect(selectScreen(observed(null), "D05")).toBe("D01");
    expect(selectScreen(observed(null, 0, true), null)).toBe("D01");
  });

  it("goes to the dashboard once it answers", () => {
    expect(selectScreen(observed(snapshot()), null)).toBe("D05");
    expect(selectScreen(observed(snapshot()), "D21")).toBe("D21");
  });
});

describe("route recording screens", () => {
  const recording = {
    draftId: "00000000-0000-4000-8000-000000000001",
    name: "Demo Route North",
    direction: "to_school",
    status: "recording",
    submission: "not_submitted",
    startedAtMs: 1_795_608_000_000,
    finishedAtMs: null,
    pointCount: 10,
    gapCount: 0,
    lastPointCapturedAtMs: 1_795_608_009_000,
    stopCount: 1,
  } as const;

  it("a recording that is moving forces the read-only recording view", () => {
    const o = observed(ready({ recording, motion: { state: "moving", parked: false } }));
    expect(selectScreen(o, null)).toBe("D08");
    expect(selectScreen(o, "D05")).toBe("D08");
    expect(selectScreen(o, "D09")).toBe("D08");
    expect(editBlocked(o)).toBe("Stop safely and confirm the bus is parked.");
  });

  it("an active run outranks recording and never shows the recording view while moving", () => {
    const o = observed(ready({ recording, run: activeRun, motion: { state: "moving", parked: false } }));
    expect(selectScreen(o, "D08")).toBe("D13");
  });

  it("parked opens editing; a locked driver is sent to unlock", () => {
    expect(selectScreen(observed(ready({ recording })), "D09")).toBe("D09");
    expect(editBlocked(observed(ready({ recording })))).toBeNull();
    const locked = observed(ready({ session: { unlocked: false } }));
    expect(selectScreen(locked, "D06")).toBe("D04");
    expect(selectScreen(locked, "D07")).toBe("D04");
  });

  it("a new recording cannot be opened while one is in progress or while not parked", () => {
    expect(selectScreen(observed(ready({ recording })), "D07")).toBe("D08");
    expect(selectScreen(observed(ready({ motion: { state: "stopped", parked: false } })), "D07")).toBe("D05");
  });

  it("Record Route reopens an in-progress recording even when not parked", () => {
    const o = observed(ready({ recording, motion: { state: "unknown", parked: false } }));
    expect(actionAvailability(o, "recordRoute").enabled).toBe(true);
    expect(actionAvailability(o, "startRoute").enabled).toBe(false);
  });
});

describe("run start and end screens", () => {
  it("preflight and end confirmation need a parked, unlocked driver", () => {
    expect(selectScreen(observed(ready()), "D12")).toBe("D12");
    expect(selectScreen(observed(ready({ motion: { state: "stopped", parked: false } })), "D12")).toBe("D05");
    expect(selectScreen(observed(ready({ session: { unlocked: false } })), "D12")).toBe("D04");
    expect(selectScreen(observed(ready({ run: activeRun })), "D23")).toBe("D23");
  });

  it("no preflight while a run is active; no end confirmation without one", () => {
    expect(selectScreen(observed(ready({ run: activeRun })), "D12")).toBe("D05");
    expect(selectScreen(observed(ready()), "D23")).toBe("D05");
  });

  it("moving during an active run never shows the end confirmation", () => {
    const o = observed(ready({ run: activeRun, motion: { state: "moving", parked: false } }));
    expect(selectScreen(o, "D23")).toBe("D13");
  });
});

const locked = { unlocked: false };
const shiftCaps: CapabilitiesPart = { ...allCaps, manageShift: { available: true } };
const fresh = { status: "valid", gpsd: "connected", receivers: 1, lastReportAgeMs: 100, lastValidFixAgeMs: 100, lastValidFixCapturedAtMs: 1_795_607_999_900 } as const;
const recordingDraft = {
  draftId: "00000000-0000-4000-8000-000000000001", name: "Demo Route North", direction: "to_school", status: "recording", submission: "not_submitted",
  startedAtMs: 1_795_608_000_000, finishedAtMs: null, pointCount: 10, gapCount: 0, lastPointCapturedAtMs: 1_795_608_009_000, stopCount: 1,
} as const;
function afterShift(extra: Partial<NonNullable<CapabilitiesPart["endAfterShift"]>> = {}): CapabilitiesPart {
  return { ...allCaps, endAfterShift: { available: true, runId: activeRun.runId, driverName: "Demo Driver", shiftEndedAtMs: 1_795_607_000_000, ...extra } };
}
function refused(over: Partial<EndedRun> = {}): EndedRun {
  return { runId: "demo_run_000", endedBy: "driver", endedAtMs: 1_795_607_000_000, endSync: "rejected", endError: "RUN_NOT_AUTHORIZED", endAttempts: 2,
    positionsRecorded: 10, positionsWaiting: 0, ...over };
}
function plan(s: DeviceSnapshot, drivers: number | null = 2) {
  return homePlan(observed(s), drivers);
}

describe("Home follows the driver's stage (audit A2-DRV-05)", () => {

  it("no driver shift: Set up shift leads where setup can open; otherwise it says what is true", () => {
    const s = ready({ session: locked, capabilities: shiftCaps });
    expect(plan(s, 0).primary).toBe("setupShift");
    expect(plan({ ...s, motion: { state: "moving", parked: false } }, 0)).toMatchObject({ primary: null, info: { title: "Stop to set up a shift" } });
    expect(plan({ ...s, capabilities: allCaps }, 0)).toMatchObject({ primary: null, info: { title: "No driver shift on this bus" } });
    // Shift setup is closed during a recording (selectScreen, D26), so it never leads there.
    expect(plan({ ...s, recording: recordingDraft }, 0)).toMatchObject({ primary: null, info: { title: "No driver shift on this bus" } });
    // Before the session answers, the driver count is unknown: never read as "no shift".
    expect(plan(s, null).primary).toBe("unlock");
  });

  it("locked with a shift: Unlock driver leads; Start Route stays a small tile that says why", () => {
    expect(plan(ready({ session: locked }))).toEqual({ primary: "unlock", info: null, trip: false, secondary: ["startRoute", "showQr", "showStudents"] });
  });

  it("ready to start: Start Route leads only when it can be used now", () => {
    expect(plan(ready())).toEqual({ primary: "startRoute", info: null, trip: false, secondary: ["showQr", "showStudents"] });
    expect(plan(ready({ motion: { state: "stopped", parked: false } })).primary).toBe("confirmParked");
    expect(plan(ready({ motion: { state: "moving", parked: false } }))).toMatchObject({ primary: null, info: { title: "Stop safely to start a trip" } });
    expect(plan(ready({ motion: { state: "unknown", parked: false } }))).toMatchObject({ primary: null, info: { title: "Waiting for a GPS fix" } });
    expect(plan(ready({ capabilities: { ...allCaps, startRoute: { available: false, reason: "No route is assigned to this bus." } } })))
      .toMatchObject({ primary: null, info: { title: "Start Route unavailable", detail: "No route is assigned to this bus." } });
  });

  it("parked active trip: At this stop leads, the trip comes next, and Start Route is not offered", () => {
    expect(plan(ready({ run: activeRun }))).toEqual({ primary: "atStop", info: null, trip: true, secondary: ["showQr", "showStudents", "endRun"] });
  });

  it("locked trip: Unlock leads only where unlocking is allowed mid-trip", () => {
    expect(plan(ready({ run: activeRun, session: locked })).primary).toBe("unlock");
    const moving = ready({ run: activeRun, session: locked, motion: { state: "moving", parked: false }, gps: fresh });
    expect(plan(moving)).toMatchObject({ primary: null, info: { title: "Stop to unlock" }, trip: true });
    // Stopped on a current fix: the same unlock the driving view offers.
    expect(plan({ ...moving, motion: { state: "stopped", parked: false } }).primary).toBe("unlock");
  });

  it("last-trip issue: only an end the school refused, not a cancellation, a pending end or refused positions", () => {
    expect(plan(ready({ lastEndedRun: refused() })).primary).toBe("reviewLastTrip");
    // Older device software sends no endedBy: the driver ended it.
    const older = refused();
    delete older.endedBy;
    expect(plan(ready({ lastEndedRun: older })).primary).toBe("reviewLastTrip");
    expect(plan(ready({ lastEndedRun: refused({ endedBy: "school", endSync: "not_needed", endError: null }) })).primary).toBe("startRoute");
    expect(plan(ready({ lastEndedRun: refused({ endSync: "pending", endError: null }) })).primary).toBe("startRoute");
    expect(plan(ready({ lastEndedRun: refused({ endSync: "accepted", endError: null, positionsRejected: 3 }) })).primary).toBe("startRoute");
    expect(lastTripNeedsReview(observed(ready({ run: activeRun, lastEndedRun: refused() })))).toBe(false);
  });

  it("once its summary was opened, the refused trip stops leading; a newer refused trip leads again", () => {
    expect(homePlan(observed(ready({ lastEndedRun: refused() })), 2, "demo_run_000").primary).toBe("startRoute");
    expect(homePlan(observed(ready({ lastEndedRun: refused({ runId: "demo_run_002" }) })), 2, "demo_run_000").primary).toBe("reviewLastTrip");
  });

  it("shift ended mid-trip: ending that trip leads, or the office must; never unlock or shift setup", () => {
    const s = ready({ run: activeRun, session: locked, capabilities: afterShift() });
    expect(plan(s)).toEqual({ primary: "endAfterShift", info: null, trip: true, secondary: ["showQr", "showStudents"] });
    expect(plan(s, 0).primary).toBe("endAfterShift");
    // After withdrawal, resending the end already saved is still ending that trip.
    expect(plan({ ...s, capabilities: afterShift({ resendOnly: true }) }).primary).toBe("endAfterShift");
    const office = afterShift({ available: false, reason: "The office withdrew this shift. Ask the office to end this trip.", shiftEndedAtMs: null });
    expect(plan({ ...s, capabilities: office })).toEqual({ primary: null, trip: true, secondary: ["showQr", "showStudents"],
      info: { title: "The office must end this trip", detail: "The office withdrew this shift. Ask the office to end this trip." } });
  });

  it("a trip whose shift ended says the office must act on its student actions, not unlock first", () => {
    const o = observed(ready({ run: activeRun, session: locked, capabilities: afterShift({ available: false, reason: "Ask the office." }) }));
    expect(shiftEndedTrip(o)).toBe(true);
    for (const id of ["showQr", "showStudents"] as const) expect(actionAvailability(o, id)).toEqual({ enabled: false, reason: SHIFT_ENDED_REASON });
    // A locked trip with a current shift still needs the driver's PIN.
    expect(actionAvailability(observed(ready({ run: activeRun, session: locked })), "showQr").reason).toBe("Unlock with your driver PIN first.");
    expect(shiftEndedTrip(observed(ready({ run: activeRun, capabilities: afterShift() })))).toBe(false);
  });

  it("across every stage the lead is a task permitted now, and a trip never offers Start Route", () => {
    const motions = [{ state: "moving", parked: false }, { state: "stopped", parked: false }, { state: "stopped", parked: true }, { state: "unknown", parked: false }] as const;
    const capsSet: CapabilitiesPart[] = [allCaps, shiftCaps, afterShift(), afterShift({ available: false, reason: "Ask the office." }),
      { ...allCaps, startRoute: { available: false, reason: "No route." } }, { ...allCaps, recordRoute: { available: false, reason: "Storage full." } }];
    let checked = 0;
    const violations: string[] = [];
    for (const isUnlocked of [true, false]) for (const run of [null, activeRun]) for (const motion of motions) for (const capabilities of capsSet)
      for (const lastEndedRun of [null, refused()]) for (const draft of [null, recordingDraft]) for (const drivers of [null, 0, 2]) {
        const o = observed(ready({ session: isUnlocked ? unlocked : locked, run, motion, capabilities, lastEndedRun, recording: draft, gps: fresh }));
        const p = homePlan(o, drivers);
        const bad = (why: string) => violations.push(`${why}: ${JSON.stringify({ isUnlocked, run: !!run, motion, capabilities, lastEndedRun: !!lastEndedRun, draft: !!draft, drivers, p })}`);
        checked++;
        if (p.trip !== (run !== null)) bad("trip flag");
        if (p.primary === null ? !(p.info?.title && p.info.detail) : p.info !== null) bad("a lead task or an explanation, never both or neither");
        if (run && (p.primary === "startRoute" || p.secondary.includes("startRoute"))) bad("Start Route offered during a trip");
        if (!isUnlocked && p.secondary.includes("endRun")) bad("End run offered while locked");
        const allowed: Record<NonNullable<typeof p.primary>, () => boolean> = {
          setupShift: () => !isUnlocked && drivers === 0 && capabilities.manageShift?.available === true && motion.state !== "moving" && !run && !draft,
          unlock: () => !isUnlocked && drivers !== 0 && unlockSubmitAllowed(o) && !shiftEndedTrip(o),
          endAfterShift: () => shiftEndedTrip(o) && capabilities.endAfterShift?.available === true,
          confirmParked: () => isUnlocked && motion.state === "stopped" && !motion.parked,
          continueRecording: () => isUnlocked && !run && draft !== null && actionAvailability(o, "recordRoute").enabled,
          reviewLastTrip: () => isUnlocked && !run && lastTripNeedsReview(o),
          startRoute: () => actionAvailability(o, "startRoute").enabled,
          atStop: () => isUnlocked && run !== null && motion.parked,
        };
        if (p.primary !== null && !allowed[p.primary]()) bad(`${p.primary} is not permitted now`);
      }
    expect(violations).toEqual([]);
    expect(checked).toBe(2 * 2 * 4 * 6 * 2 * 2 * 3);
  });
});
