import type { RequestStatus } from "@itssb/contracts";
import { useEffect, useState } from "react";
import { queryState, type QueryState, type StaffSource } from "./source";
export interface RequestFilters { status: RequestStatus; fromDate: string; throughDate: string; routeId: string }
export const DEFAULT_REQUEST_FILTERS: RequestFilters = { status: "pending", fromDate: "", throughDate: "", routeId: "" };
export interface RequestPage { requests: unknown[]; nextCursor: string | null }
export type RequestHistory<T extends RequestPage> = ReturnType<typeof useRequestHistory<T>>;

/** Responses and cursor chains belong to their source, query and applied filters. */
export function useRequestHistory<T extends RequestPage>(source: StaffSource, name: "enrollment:pageRequests" | "guardianLinks:pageRequests") {
  const [filters, setFilters] = useState(DEFAULT_REQUEST_FILTERS);
  const [cursors, setCursors] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const cursor = cursors.at(-1);
  const key = JSON.stringify({ status: filters.status, ...(cursor ? { cursor } : {}),
    ...(filters.fromDate ? { fromDate: filters.fromDate } : {}), ...(filters.throughDate ? { throughDate: filters.throughDate } : {}),
    ...(name === "enrollment:pageRequests" && filters.routeId ? { routeId: filters.routeId } : {}) });
  const [answer, setAnswer] = useState<{ source: StaffSource; name: string; key: string; refresh: number; state: QueryState<T> } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: QueryState<T>) => { if (active) setAnswer({ source, name, key, refresh, state }); };
    const unsubscribe = source.watch(name, JSON.parse(key) as Record<string, string>, raw => {
      const state = queryState<T>(raw, name);
      if (state.kind === "ready" && (!Array.isArray(state.value.requests) || (state.value.nextCursor !== null
        && (typeof state.value.nextCursor !== "string" || !state.value.nextCursor || state.value.nextCursor === cursor)))) {
        receive({ kind: "failed" });
      } else receive(state);
    }, () => receive({ kind: "failed" }));
    return () => { active = false; unsubscribe(); };
  }, [source, name, key, cursor, refresh]);
  let state: QueryState<T> = answer?.source === source && answer.name === name && answer.key === key && answer.refresh === refresh
    ? answer.state : { kind: "loading" };
  if (state.kind === "ready" && state.value.nextCursor && cursors.includes(state.value.nextCursor)) state = { kind: "failed" };
  return { state, filters, page: cursors.length + 1,
    apply(value: RequestFilters) { setFilters(value); setCursors([]); },
    first() { setCursors([]); }, previous() { setCursors(previous => previous.slice(0, -1)); },
    retry() { setRefresh(previous => previous + 1); },
    next() { if (state.kind === "ready" && state.value.nextCursor) { const next = state.value.nextCursor; setCursors(previous => previous.includes(next) ? previous : [...previous, next]); } },
  };
}
