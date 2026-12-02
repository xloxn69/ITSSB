import { describe, expect, it } from "vitest";
import { tripShiftNote } from "./tripShift";

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 1, 15);

describe("the driver shift behind an active trip", () => {
  it("a running shift that the bus can use says only when it ends", () => {
    expect(tripShiftNote({ expiresAtMs: now + HOUR, withdrawn: false, endableUntilMs: now + 7 * HOUR }, now))
      .toEqual({ tone: null, text: expect.stringMatching(/^Driver shift until .+\.$/) });
  });

  it("an ended shift still inside the window says until when the bus can end the trip", () => {
    const note = tripShiftNote({ expiresAtMs: now - HOUR, withdrawn: false, endableUntilMs: now + 5 * HOUR }, now);
    expect(note.tone).toBe("aging");
    expect(note.text).toMatch(/can still end this trip on the bus until/);
  });

  it("claims nothing about who can end the trip while the page is disconnected", () => {
    const note = tripShiftNote({ expiresAtMs: now - HOUR, withdrawn: false, endableUntilMs: now + 5 * HOUR }, now, false);
    expect(note.tone).toBe("unknown");
    expect(note.text).toMatch(/can't be confirmed/);
    expect(note.text).not.toMatch(/can still end|Cancel run/);
  });

  it("only the office can end it when the shift is withdrawn, past the window, or no longer usable on the bus", () => {
    for (const shift of [
      { expiresAtMs: now - HOUR, withdrawn: true, endableUntilMs: now + 5 * HOUR },
      { expiresAtMs: now - 7 * HOUR, withdrawn: false, endableUntilMs: now - HOUR },
      { expiresAtMs: now - HOUR, withdrawn: false }, // credential replaced, device revoked or driver removed
      { expiresAtMs: now + HOUR, withdrawn: false }, // even before expiry
    ]) {
      const note = tripShiftNote(shift, now);
      expect(note.tone).toBe("stale");
      expect(note.text).toMatch(/can't end this trip on the bus/);
      expect(note.text).toMatch(/Cancel run; families then see the trip as cancelled/);
    }
  });
});
