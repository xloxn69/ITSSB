import type { SchoolTransportContact, TelemetryEvent } from "./index.js";

export const demoSchoolTransportContact: SchoolTransportContact = {
  officeName: "Example School Transport Office",
  phone: "+1 (202) 555-0142",
  email: "transport@example.invalid",
  hours: "Weekdays, 7 AM–4 PM",
};

/**
 * Canonical fictional fixture (docs/08 §4). Fake IDs and coordinates; never
 * paste these into a real deployment.
 */
export const demoTelemetryEvent: TelemetryEvent = {
  eventId: "5fe2a60d-7c11-45b9-995d-f50192adea42",
  bootId: "3cd44c56-c96b-4b83-a970-5414990bc25a",
  sequence: 42,
  runSequence: 918,
  runId: "demo_run_001",
  capturedAtMs: 1795609085000,
  latitude: 34.1,
  longitude: -83.98,
  speedMps: 7.2,
  headingDegrees: 95.0,
  horizontalAccuracyM: null,
  fixMode: 3,
};

export * from "./trackingFixtures.js";
export * from "./tripEventFixtures.js";
export * from "./demoRoute.js";
export * from "./healthFixtures.js";
export * from "./enrollmentFixtures.js";
export * from "./checkInFixtures.js";
export * from "./notificationFixtures.js";
export * from "./routeDraftFixtures.js";
export * from "./runReportFixtures.js";
export * from "./staffAccessFixtures.js";
export * from "./routeReviewFixtures.js";
export * from "./driverSessionFixtures.js";
