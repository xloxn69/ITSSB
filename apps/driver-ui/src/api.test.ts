import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, noAnswer, RequestIds } from "./api.js";

const sessionAnswer = (seconds: number) => new Response(JSON.stringify({
  csrfToken: "fictional", driver: null, drivers: [], lockoutRemainingS: seconds,
}));

describe("request ids", () => {
  it("a retry of the same action reuses its id until the device answers", () => {
    let n = 0;
    const ids = new RequestIds(() => `id-${++n}`);
    const first = ids.for("markStop");
    expect(ids.for("markStop")).toBe(first); // double tap / timeout retry
    expect(ids.for("finish")).not.toBe(first);
    ids.answered("markStop");
    expect(ids.for("markStop")).not.toBe(first); // a new stop is a new action
  });

  it("a timeout keeps the id; a refusal or acceptance releases it", () => {
    expect(noAnswer(new Error("aborted"))).toBe(true);
    expect(noAnswer(new ApiError(503, "X", "x"))).toBe(true);
    expect(noAnswer(new ApiError(409, "NOT_PARKED", "x"))).toBe(false);
  });
});

describe("observed PIN lockout", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("uses monotonic elapsed time and waits for authority at each expiry", async () => {
    vi.resetModules();
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { fetchSession, sessionLockout, refreshExpiredLockout } = await import("./api.js");
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>(r => { resolve = r; });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(sessionAnswer(3))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(sessionAnswer(0)));
    await fetchSession();
    now += 1000;
    vi.spyOn(Date, "now").mockReturnValue(-10_000_000);
    expect(sessionLockout()).toMatchObject({ remainingS: 2, checking: false });
    now += 2000;
    const refresh = refreshExpiredLockout();
    expect(sessionLockout()).toMatchObject({ remainingS: 0, checking: true });
    // Another client's later attempt can extend the server's lockout.
    resolve(sessionAnswer(12));
    await refresh;
    expect(sessionLockout()).toMatchObject({ remainingS: 12, checking: false });
    now += 12_000;
    expect(sessionLockout().checking).toBe(true);
    await refreshExpiredLockout();
    expect(sessionLockout()).toEqual({ remainingS: 0, checking: false, error: null });
  });

  it("keeps an expired lockout blocked after failure, then recovers on retry", async () => {
    vi.resetModules();
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { fetchSession, sessionLockout, refreshExpiredLockout } = await import("./api.js");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(sessionAnswer(1))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(sessionAnswer(0)));
    await fetchSession();
    now = 1000;
    await expect(refreshExpiredLockout()).rejects.toThrow("offline");
    expect(sessionLockout()).toMatchObject({ remainingS: 0, checking: true, error: expect.any(String) });
    now += 1000;
    await refreshExpiredLockout();
    expect(sessionLockout()).toEqual({ remainingS: 0, checking: false, error: null });
  });
});
