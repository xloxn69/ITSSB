import { expect, it } from "vitest";
import installed from "../fixtures/driverSession.installed.json" with { type: "json" };
import { driverSessionFixtureFiles } from "./driverSessionFixtures.js";
import { normalizeDriverPairing } from "./driverSessions.js";

it("keeps the native and device shift fixture equal to the typed shared contract", () => {
  expect(installed).toEqual(driverSessionFixtureFiles["driverSession.installed"]);
});
it("normalizes a locator without accepting ambiguous or malformed pairing text", () => {
  expect(normalizeDriverPairing("abcd2-34567")).toBe("ABCD234567");
  for (const value of ["ABCD23456", "ABCD2345678", "ABCD23456O", "ABCD23456I", "ABCD234560"]) expect(normalizeDriverPairing(value)).toBeNull();
});
