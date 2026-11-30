import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { DraftLibrary, type DraftPage } from "./draftLibrary";
import type { DraftSummary } from "./snapshot";

const draft = (id: string): DraftSummary & { archived: boolean } => ({ draftId: id, name: `Example ${id}`, direction: "to_school", status: "finished", submission: "not_submitted", startedAtMs: 1, finishedAtMs: 2, pointCount: 2, stopCount: 1, gapCount: 0, lastPointCapturedAtMs: 1, archived: false });
const page = (id: string, nextCursor: string | null = null): DraftPage => ({ drafts: [draft(id)], total: 27, nextCursor });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
afterEach(() => vi.restoreAllMocks());

describe("complete draft library navigation", () => {
  it("keeps the selected page on refresh and returns to the same previous cursor", async () => {
    vi.spyOn(api, "draftPage").mockImplementation(async (_filter, cursor) => cursor === "older" ? page("old", "oldest") : page("new", "older"));
    const library = new DraftLibrary(() => {});
    await library.reload();
    await library.page(true);
    await library.reload();
    expect(library.state.drafts?.[0]?.draftId).toBe("old");
    expect(library.state.previous).toEqual([null]);
    await library.page(false);
    expect(library.state.drafts?.[0]?.draftId).toBe("new");
    expect(library.state.previous).toEqual([]);
  });
  it("ignores a late page after the driver chooses another filter", async () => {
    const old = deferred<DraftPage>();
    vi.spyOn(api, "draftPage").mockImplementation(async filter => filter === "all" ? old.promise : page("needs_attention"));
    const library = new DraftLibrary(() => {});
    const loading = library.reload();
    await library.filter("attention");
    old.resolve(page("wrong_filter")); await loading;
    expect(library.state.filter).toBe("attention");
    expect(library.state.drafts?.[0]?.draftId).toBe("needs_attention");
    expect(library.state.loading).toBe(false);
  });
  it("drops a late protected answer after lock or a service/session change", async () => {
    const old = deferred<DraftPage>();
    vi.spyOn(api, "draftPage").mockReturnValue(old.promise);
    const library = new DraftLibrary(() => {});
    const loading = library.reload(); library.reset();
    old.resolve(page("previous_driver")); await loading;
    expect(library.state.drafts).toBeNull();
    expect(library.state.total).toBeNull();
  });
  it("a failed read stays retryable and never becomes an empty successful result", async () => {
    vi.spyOn(api, "draftPage").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page("recovered"));
    const library = new DraftLibrary(() => {});
    await library.reload();
    expect(library.state.error).not.toBeNull();
    expect(library.state.total).toBeNull();
    expect(library.state.drafts).toBeNull();
    await library.reload();
    expect(library.state.error).toBeNull();
    expect(library.state.drafts?.[0]?.draftId).toBe("recovered");
  });
});
