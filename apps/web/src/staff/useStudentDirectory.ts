import type { StudentDirectoryResult } from "@itssb/contracts";
import { useEffect, useState } from "react";
import { queryState, type QueryState, type StaffSource } from "./source";
import type { Ready } from "./ui";

type Directory = Ready<StudentDirectoryResult>;

/** Own each answer by source and cursor/filter, including callbacks arriving after unsubscribe. */
export function useStudentDirectory(source: StaffSource) {
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const key = JSON.stringify({ ...(cursor ? { cursor } : {}), ...(search ? { text: search } : {}) });
  const [answer, setAnswer] = useState<{ source: StaffSource; key: string; state: QueryState<Directory> } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: QueryState<Directory>) => { if (active) setAnswer({ source, key, state }); };
    const stop = source.watch("students:page", JSON.parse(key) as Record<string, string>, raw => {
      const state = queryState<Directory>(raw, "students:page");
      if (state.kind === "ready" && (!Array.isArray(state.value.students)
        || (state.value.nextCursor !== null && (typeof state.value.nextCursor !== "string" || !state.value.nextCursor
          || state.value.nextCursor === cursor)))) receive({ kind: "failed" });
      else receive(state);
    }, () => receive({ kind: "failed" }));
    return () => { active = false; stop(); };
  }, [source, key, cursor]);
  const state: QueryState<Directory> = answer?.source === source && answer.key === key ? answer.state : { kind: "loading" };
  return {
    state, search, page: cursors.length + 1,
    find(text: string) { setSearch(text.trim()); setCursors([]); },
    first() { setCursors([]); },
    previous() { setCursors(previous => previous.slice(0, -1)); },
    next() { if (state.kind === "ready" && state.value.nextCursor) setCursors(previous => previous.at(-1) === state.value.nextCursor ? previous : [...previous, state.value.nextCursor!]); },
  };
}
