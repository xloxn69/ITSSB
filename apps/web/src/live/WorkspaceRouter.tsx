import type { ListRoutesResult } from "@itssb/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { takeLinkedCode } from "../family/FamilyApp";
import { FamilyTrackingVisibility } from "../family/FamilyTrackingVisibility";
import { type QueryState, queryState, type StaffSource } from "../staff/source";
import type { Ready } from "../staff/ui";

/** Destination selection only; every protected read and write still checks access on the server. */
export function WorkspaceRouter({ source, family, staff }: {
  source: StaffSource; family: ReactNode; staff: ReactNode;
}) {
  const [hash, setHash] = useState(() => location.hash);
  const [chooseDefault, setChooseDefault] = useState(() =>
    ["", "#", "#/"].includes(location.hash) && takeLinkedCode(location) === null);
  const [access, setAccess] = useState<QueryState<Ready<ListRoutesResult>>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const staffPage = /^#\/staff(?:\/|$)/.test(hash);
  const familyActive = !chooseDefault && !staffPage;
  const staffActive = !chooseDefault && staffPage && access.kind === "ready";
  const [visitedFamily, setVisitedFamily] = useState(false);
  const [visitedStaff, setVisitedStaff] = useState(false);

  useEffect(() => {
    const changed = () => { setChooseDefault(false); setHash(location.hash); };
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  useEffect(() => {
    let active = true;
    const stop = source.watch("routes:page", {},
      raw => { if (active) setAccess(queryState(raw, "routes:page")); },
      () => { if (active) setAccess({ kind: "failed" }); });
    return () => { active = false; stop(); };
  }, [source, attempt]);
  useEffect(() => {
    if (!chooseDefault) return;
    if (access.kind === "ready") location.replace("#/staff/overview");
    else if (access.kind === "access_unavailable") setChooseDefault(false);
  }, [chooseDefault, access]);
  useEffect(() => { if (familyActive) setVisitedFamily(true); }, [familyActive]);
  useEffect(() => { if (staffActive) setVisitedStaff(true); }, [staffActive]);

  const retry = () => { setAccess({ kind: "loading" }); setAttempt(value => value + 1); };
  const needsCheck = chooseDefault || (staffPage && access.kind !== "ready");
  return <div className="stack">
    {access.kind === "ready" && !chooseDefault && <nav className="row" aria-label="Workspaces">
      <a className="chip" href="#/staff/overview" aria-current={staffPage ? "page" : undefined}>Staff workspace</a>
      <a className="chip" href="#/track" aria-current={familyActive ? "page" : undefined}>Family trips</a>
    </nav>}
    {needsCheck && <section className="card message" aria-busy={access.kind === "loading" || undefined}>
      {access.kind === "loading" || (chooseDefault && access.kind === "ready") ?
        <h2>Checking your workspaces…</h2> : access.kind === "access_unavailable" ? <>
          <h2>{access.reason === "unauthenticated" ? "Signed out" : "Staff access needed"}</h2>
          <p className="muted">{access.reason === "unauthenticated" ? "Sign in again to check your access." :
            "You don't currently have active staff access. Ask an administrator if you need it."}</p>
        </> : <>
          <h2>Couldn't check your workspaces</h2>
          <p className="muted">Check your connection and try again. Staff access has not been confirmed.</p>
          <button type="button" className="btn" onClick={retry}>Try again</button>
        </>}
      <a className="btn" href="#/track">Family trips</a>
    </section>}
    {(visitedFamily || familyActive) && <div hidden={!familyActive}>
      <FamilyTrackingVisibility value={familyActive}>{family}</FamilyTrackingVisibility>
    </div>}
    {access.kind === "ready" && (visitedStaff || staffActive) && <div hidden={!staffActive}>{staff}</div>}
  </div>;
}
