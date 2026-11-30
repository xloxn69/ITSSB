import { useEffect, useRef, useState } from "react";
import { ageClockMs, MAX_SERVER_TIME_ROUND_TRIP_MS, readInstant, verifiedClock, type ServerClock } from "../tracking/clock";
import type { StaffSource } from "./source";

export interface InvitationClock {
  nowMs: number | null;
  confirmed: boolean;
  checking: boolean;
  refresh(): void;
}

/** Query timestamps may be cached. Check uncached time, then advance it without renewing an expired code. */
export function useInvitationClock(source: StaffSource): InvitationClock {
  const [state, setState] = useState({ nowMs: null as number | null, confirmed: false, checking: true });
  const refresh = useRef(() => {});
  useEffect(() => {
    let active = true;
    let clock: ServerClock | null = null;
    let floor: number | null = null;
    let confirmed = false;
    let checking = false;
    let generation = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      if (!active) return;
      if (clock) floor = Math.max(floor ?? 0, ageClockMs(clock, readInstant()));
      setState({ nowMs: floor, confirmed, checking });
    };
    const check = () => {
      if (checking) return;
      const current = ++generation;
      checking = true;
      confirmed = false;
      publish();
      const sent = readInstant();
      const fail = () => {
        if (!active || current !== generation) return;
        clearTimeout(timeout);
        generation++;
        checking = false;
        confirmed = false;
        publish();
      };
      timeout = setTimeout(fail, MAX_SERVER_TIME_ROUND_TRIP_MS);
      void Promise.resolve().then(() => source.serverTime()).then(serverNowMs => {
        if (!active || current !== generation) return;
        const received = readInstant();
        const sample = verifiedClock(sent, received, serverNowMs);
        if (!sample) { fail(); return; }
        clearTimeout(timeout);
        // Keep an advancing anchor, not just a floor that an older sample must catch up to.
        const previousNow = Math.max(floor ?? 0, clock ? ageClockMs(clock, received) : 0);
        if (!clock || ageClockMs(sample, received) >= previousNow) clock = sample;
        confirmed = true;
        checking = false;
        publish();
      }).catch(fail);
    };
    const visible = () => { if (!document.hidden) check(); };
    refresh.current = check;
    check();
    const timer = setInterval(publish, 1000);
    window.addEventListener("online", check);
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      generation++;
      clearTimeout(timeout);
      clearInterval(timer);
      refresh.current = () => {};
      window.removeEventListener("online", check);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [source]);
  return { ...state, refresh: () => refresh.current() };
}

export function unconfirmedExpiry(clock: InvitationClock): string {
  return clock.checking ? "Checking expiry…" : "Expiry unconfirmed";
}
