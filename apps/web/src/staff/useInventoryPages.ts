import { useEffect, useState } from "react";
import { queryState, type QueryState, type StaffQueryName, type StaffSource } from "./source";

export interface InventoryPage {
  nextCursor: string | null;
}

/** The applied search: text and, for devices, the name it searches. Empty lists every record. */
export type InventorySearch = { text?: string; field?: string };

export type InventoryPages<T extends InventoryPage> = ReturnType<typeof useInventoryPages<T>>;

/**
 * One paged staff read (docs/08 §11). Each answer belongs to its source,
 * query, scope, search, cursor and retry, so a late answer for another page
 * never shows as this one. A page without its rows, or whose cursor repeats
 * an earlier page, is a failure, never a short list.
 */
export function useInventoryPages<T extends InventoryPage>(
  source: StaffSource,
  name: StaffQueryName,
  rowsKey: string,
  scope: Record<string, string> = {},
) {
  const [search, setSearch] = useState<InventorySearch>({});
  const [cursors, setCursors] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const cursor = cursors.at(-1);
  const key = JSON.stringify({
    ...scope,
    ...(search.text ? { text: search.text } : {}),
    ...(search.text && search.field ? { field: search.field } : {}),
    ...(cursor ? { cursor } : {}),
  });
  const [answer, setAnswer] = useState<{
    source: StaffSource; name: string; key: string; refresh: number; state: QueryState<T>; receivedAtWallMs: number;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: QueryState<T>) => {
      if (active) setAnswer({ source, name, key, refresh, state, receivedAtWallMs: Date.now() });
    };
    const unsubscribe = source.watch(name, JSON.parse(key) as Record<string, string>, (raw) => {
      const state = queryState<T>(raw, name);
      if (state.kind === "ready") {
        const value = state.value as unknown as Record<string, unknown>;
        const next = value.nextCursor;
        if (!Array.isArray(value[rowsKey]) || (next !== null && (typeof next !== "string" || !next || next === cursor))) {
          receive({ kind: "failed" });
          return;
        }
      }
      receive(state);
    }, () => receive({ kind: "failed" }));
    return () => {
      active = false;
      unsubscribe();
    };
  }, [source, name, key, cursor, refresh, rowsKey]);
  const current = answer?.source === source && answer.name === name && answer.key === key && answer.refresh === refresh ? answer : null;
  let state: QueryState<T> = current?.state ?? { kind: "loading" };
  if (state.kind === "ready" && state.value.nextCursor && cursors.includes(state.value.nextCursor)) state = { kind: "failed" };
  return {
    state,
    receivedAtWallMs: current?.receivedAtWallMs ?? 0,
    search,
    page: cursors.length + 1,
    find(next: InventorySearch) {
      const text = next.text?.trim() ?? "";
      setSearch(text ? { text, ...(next.field ? { field: next.field } : {}) } : {});
      setCursors([]);
    },
    first() { setCursors([]); },
    previous() { setCursors((previous) => previous.slice(0, -1)); },
    next() {
      if (state.kind !== "ready" || !state.value.nextCursor) return;
      const next = state.value.nextCursor;
      setCursors((previous) => (previous.includes(next) ? previous : [...previous, next]));
    },
    retry() { setRefresh((previous) => previous + 1); },
  };
}
