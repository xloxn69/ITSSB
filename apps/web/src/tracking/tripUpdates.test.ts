import { myAlertsTripUpdates, myPreferenceTripUpdates } from "@itssb/contracts/fixtures";
import { describe, expect, it } from "vitest";
import { alertsSnapshot, preferenceSnapshot } from "./mapping";
import { alertCurrency } from "./alertDetail";
import { alertRow } from "./presentation";

describe("operational family inbox", () => {
  it("merges dated operational facts with estimates without assigning an ETA to a cancellation", () => {
    const result = alertsSnapshot(myAlertsTripUpdates);
    if (result.kind !== "ready") throw new Error("Expected authorized fixture");
    expect(result.alerts).toHaveLength(3);
    expect(alertRow(result.alerts[0]!, "UTC")).toMatchObject({ title: "Replacement trip started" });
    const cancellation = result.alerts.find((item) => item.alertId === "demo_trip_update_001")!;
    expect(alertRow(cancellation, "UTC").detail).not.toContain("Estimated arrival");
    expect(alertRow(cancellation, "UTC").detail).toContain("2026-11-25");
  });
  it("retains the independent phone-update preference", () => {
    expect(preferenceSnapshot(myPreferenceTripUpdates)).toMatchObject({ preference: { tripUpdatesEnabled: true, approachingEnabled: false } });
  });
  it("never treats an operational fact as a valid estimate or another assignment's state", () => {
    const result = alertsSnapshot(myAlertsTripUpdates);
    if (result.kind !== "ready") throw new Error("Expected authorized fixture");
    const update = result.alerts[0]!;
    expect(alertCurrency(update, {kind: "checking"})).toEqual({kind: "checking"});
    expect(alertCurrency(update, {kind: "disconnected"})).toEqual({kind: "unconfirmed"});
    expect(alertCurrency(update, {kind: "unknown"})).toEqual({kind: "unknown"});
    expect(alertCurrency(update, {kind: "no_active_run", assignmentId: "another"})).toEqual({kind: "unknown"});
    expect(alertCurrency(update, {kind: "no_active_run", assignmentId: update.assignmentId}))
      .toEqual({kind: "recorded_update"});
  });

});
