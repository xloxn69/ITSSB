import { useEffect, useState } from "react";
import type { FamilyArgs, FamilyQueryName, FamilySource } from "./familySource";

type Loadable<T> = { kind: "loading" } | { kind: "ready"; value: T } | { kind: "failed" };

/**
 * A read with an explicit Retry: it subscribes again with the same input.
 * Only the current subscription's answers count, so a late answer for an
 * earlier code or attempt never replaces the current one. Retrying a read
 * never resends a command.
 */
export function useFamilyQuery<T>(source: FamilySource, name: FamilyQueryName, args: FamilyArgs | null): Loadable<T> & { retry: () => void } {
  const key = args ? JSON.stringify(args) : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Loadable<T>>({ kind: "loading" });
  useEffect(() => {
    setState({ kind: "loading" });
    if (key === null) return;
    let current = true;
    const stop = source.watch(
      name,
      JSON.parse(key) as FamilyArgs,
      (raw) => { if (current) setState({ kind: "ready", value: raw as T }); },
      () => { if (current) setState({ kind: "failed" }); },
    );
    return () => { current = false; stop(); };
  }, [source, name, key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
