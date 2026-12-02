import type {
  MyAlertsResult,
  MyPreferenceResult,
  RegisterDeviceResult,
  SetPreferencesResult,
} from "./notifications.js";

/**
 * Canonical fictional notification fixtures (docs/08 §9–10). Fake IDs and
 * places. `bun run fixtures` writes them to `fixtures/*.json` for the Swift
 * tests; a test fails if the JSON drifts from these values.
 */

const SERVER_NOW_MS = 1795609085500;

export const myPreferenceReady: MyPreferenceResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: SERVER_NOW_MS,
  preference: {
    assignmentId: "demo_assignment_001",
    approachingEnabled: true,
    approachingMinutes: 5,
    updatedAtMs: 1795600000000,
  },
};

export const myPreferenceDefault: MyPreferenceResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: SERVER_NOW_MS,
  preference: { assignmentId: "demo_assignment_001", approachingEnabled: false, approachingMinutes: 5, updatedAtMs: null },
};

export const setPreferencesSaved: SetPreferencesResult = {
  schemaVersion: 1,
  status: "saved",
  serverNowMs: SERVER_NOW_MS,
  preference: {
    assignmentId: "demo_assignment_001",
    approachingEnabled: true,
    approachingMinutes: 7,
    updatedAtMs: SERVER_NOW_MS,
  },
};

export const registerDeviceRegistered: RegisterDeviceResult = {
  schemaVersion: 1,
  status: "registered",
  serverNowMs: SERVER_NOW_MS,
  pushEnabled: true,
};

export const myAlertsReady: MyAlertsResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: SERVER_NOW_MS,
  alerts: [
    {
      alertId: "demo_alert_001",
      type: "approaching",
      assignmentId: "demo_assignment_001",
      runId: "demo_run_001",
      stopLabel: "Oak & Pine",
      createdAtMs: 1795609085450,
      predictedArrivalAtMs: 1795609325000,
      predictionGeneratedAtMs: 1795609085450,
    },
  ],
};

export const myAlertsEmpty: MyAlertsResult = {
  schemaVersion: 1,
  status: "ready",
  serverNowMs: SERVER_NOW_MS,
  alerts: [],
};

/** Additive envelope: legacy `alerts` is unchanged, with no invented arrival fields on trip facts. */
export const myAlertsTripUpdates: MyAlertsResult = {
  ...myAlertsReady,
  status: "ready",
  tripUpdates: [
    { alertId: "demo_trip_update_002", type: "replacement_started", assignmentId: "demo_assignment_001",
      runId: "demo_replacement_run_001", serviceDate: "2026-11-25", serviceTimezone: "America/New_York", createdAtMs: SERVER_NOW_MS },
    { alertId: "demo_trip_update_001", type: "trip_cancelled", assignmentId: "demo_assignment_001",
      runId: "demo_run_001", serviceDate: "2026-11-25", serviceTimezone: "America/New_York", createdAtMs: SERVER_NOW_MS - 60_000 },
  ],
};
export const myPreferenceTripUpdates: MyPreferenceResult = {
  schemaVersion: 1, status: "ready", serverNowMs: SERVER_NOW_MS,
  preference: { assignmentId: "demo_assignment_001", approachingEnabled: false,
    approachingMinutes: 5, tripUpdatesEnabled: true, updatedAtMs: SERVER_NOW_MS },
};

/** File name (without `.json`) → fixture. The Swift tests load these names. */
export const notificationFixtureFiles = {
  "myPreference.ready": myPreferenceReady,
  "myPreference.default": myPreferenceDefault,
  "setPreferences.saved": setPreferencesSaved,
  "registerDevice.registered": registerDeviceRegistered,
  "myAlerts.ready": myAlertsReady,
  "myAlerts.empty": myAlertsEmpty,
  "myAlerts.tripUpdates": myAlertsTripUpdates,
  "myPreference.tripUpdates": myPreferenceTripUpdates,
} as const;
