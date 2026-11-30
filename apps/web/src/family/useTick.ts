import { useEffect, useState } from "react";
import { readInstant } from "../tracking/clock";

/** Re-renders every second so the age advances without a new update (docs/06 §9). */
export function useTick(): ReturnType<typeof readInstant> {
  const [now, setNow] = useState(readInstant);
  useEffect(() => {
    const id = setInterval(() => setNow(readInstant()), 1_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
