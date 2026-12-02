import type { RecentRun, StaffTripPageResult } from "@itssb/contracts";
import { useEffect, useState } from "react";
import { queryState, type QueryState, type StaffSource } from "./source";
import type { Ready } from "./ui";

type TripPage = Ready<StaffTripPageResult>;

/** Each answer belongs to its source, filter and cursor, even after unsubscribe. */
export function useTripHistory(source: StaffSource) {
  const [filter, setFilter] = useState<RecentRun["state"] | "">("");
  const [dates, setDates] = useState({ from: "", through: "" });
  const [order, setOrder] = useState<"receipt" | "service">("receipt");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const key = JSON.stringify({
    ...(cursor ? { cursor } : {}), ...(filter ? { state: filter } : {}),
    ...(dates.from ? { fromServiceDate: dates.from } : {}),
    ...(dates.through ? { throughServiceDate: dates.through } : {}),
    ...(order === "service" ? { order } : {}),
  });
  const [answer, setAnswer] = useState<{ source: StaffSource; key: string; state: QueryState<TripPage> } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: QueryState<TripPage>) => { if (active) setAnswer({ source, key, state }); };
    const unsubscribe = source.watch("checkIns:tripPage", JSON.parse(key) as Record<string, string>, raw => {
      const state = queryState<TripPage>(raw, "checkIns:tripPage");
      if (state.kind === "ready" && (state.value.nextCursor !== null
        && (typeof state.value.nextCursor !== "string" || !state.value.nextCursor || state.value.nextCursor === cursor))) {
        receive({ kind: "failed" });
      } else receive(state);
    }, () => receive({ kind: "failed" }));
    return () => { active = false; unsubscribe(); };
  }, [source, key, cursor]);
  let state: QueryState<TripPage> = answer?.source === source && answer.key === key ? answer.state : { kind: "loading" };
  if (state.kind === "ready" && state.value.nextCursor && cursors.includes(state.value.nextCursor)) state = { kind: "failed" };
  return {
    state, filter, dates, order, page: cursors.length + 1,
    changeDates(from: string, through: string) {
      setDates({ from, through }); setOrder(from || through ? "service" : "receipt"); setCursors([]);
    },
    changeOrder(value: "receipt" | "service") { setOrder(value); setCursors([]); },
    setFilter(value: RecentRun["state"] | "") { setFilter(value); setCursors([]); },
    first() { setCursors([]); },
    previous() { setCursors(previous => previous.slice(0, -1)); },
    next() {
      if (state.kind === "ready" && state.value.nextCursor) {
        const next = state.value.nextCursor;
        setCursors(previous => previous.includes(next) ? previous : [...previous, next]);
      }
    },
  };
}
