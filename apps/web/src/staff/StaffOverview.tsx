import type { EnrollmentRequestsPageResult, GuardianLinkRequestsPageResult, DraftInventoryPageResult, ListServiceDaysResult, StaffTripPageResult } from "@itssb/contracts";
import type { ReactNode } from "react";
import { dateTime } from "./format";
import type { QueryState, StaffSource } from "./source";
import { Loaded, Notice, type Ready, useNow, useStaffQuery, type Watched } from "./ui";

function Snapshot({ serverNowMs, receivedAtWallMs }: { serverNowMs: number; receivedAtWallMs: number }) {
  const now = useNow();
  const age = Math.max(0, Math.floor((now - receivedAtWallMs) / 1000));
  return <p className="muted small">Server snapshot: {dateTime(serverNowMs)} · Received {age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`} ago.
    {age >= 60 && " Reload to confirm the current state."}</p>;
}

function pageCount(count: number, nextCursor: string | null) {
  return `${count}${nextCursor !== null ? "+" : ""}`;
}

/** One section's read: a failure stays local, with its own Retry; the other sections keep working. */
function Part<T>({ query, label, children }: { query: Watched<T>; label: string; children: (value: T) => ReactNode }) {
  if (query.state.kind === "failed") {
    return <div className="stack-sm">
      <p className="muted">Couldn&apos;t load {label}. Nothing here is assumed; the other sections are unaffected.</p>
      <button type="button" className="btn" onClick={query.retry}>Retry {label}</button>
    </div>;
  }
  return <Loaded state={query.state}>{children}</Loaded>;
}

export function StaffOverview({ source }: { source: StaffSource }) {
  const calendar = useStaffQuery<Ready<ListServiceDaysResult>>(source, "calendar:listDays");
  const trips = useStaffQuery<Ready<StaffTripPageResult>>(source, "checkIns:tripPage", { state: "active" });
  const enrollment = useStaffQuery<Ready<EnrollmentRequestsPageResult>>(source, "enrollment:pageRequests", { status: "pending" });
  const guardians = useStaffQuery<Ready<GuardianLinkRequestsPageResult>>(source, "guardianLinks:pageRequests", { status: "pending" });
  const drafts = useStaffQuery<Ready<DraftInventoryPageResult>>(source, "routes:pageDrafts", { status: "submitted" });
  const reads: Watched<unknown>[] = [calendar, trips, enrollment, guardians, drafts];
  const header = <header className="stack-sm"><h1>Overview</h1><p className="muted">Start with service changes, trips and work waiting for review.</p></header>;
  // Every read shares one sign-in: an access problem is the page's problem, said once.
  const access = reads.map((read) => read.state)
    .find((state): state is Extract<QueryState<unknown>, { kind: "access_unavailable" }> => state.kind === "access_unavailable");
  if (access) {
    return <>{header}{access.reason === "unauthenticated"
      ? <Notice title="Signed out" detail="Sign in again with a staff account." />
      : <Notice title="Staff access needed" detail="This account isn't a staff account. Ask an administrator for access." />}</>;
  }
  // Nothing loaded at all is one outage, with one Retry for everything.
  if (reads.every((read) => read.state.kind === "failed")) {
    return <>{header}<section className="card message stack">
      <h2>Couldn&apos;t load the overview</h2>
      <p className="muted">Check your connection, then retry. Nothing shown here is assumed.</p>
      <button type="button" className="btn btn-primary" onClick={() => reads.forEach((read) => read.retry())}>Retry the overview</button>
    </section></>;
  }
  return <>
    {header}
    <ServiceExceptions query={calendar} />
    <ActiveTrips query={trips} />
    <section className="card stack" aria-labelledby="overview-reviews">
      <h2 id="overview-reviews">Pending reviews</h2>
      <div className="staff-review-grid">
        <RequestCount query={enrollment} kind="enrollment" />
        <RequestCount query={guardians} kind="guardians" />
        <DraftCount query={drafts} />
      </div>
    </section>
    <section className="card stack" aria-labelledby="overview-operations">
      <h2 id="overview-operations">Bus and driver operations</h2>
      <p className="muted small">Review contact age for a bus that is not reporting, or check a driver&apos;s operating access.</p>
      <div className="row"><a className="btn" href="#/staff/devices">Buses & devices</a><a className="btn" href="#/staff/drivers">Drivers & grants</a><a className="btn" href="#/staff/diagnostics">Diagnostics</a></div>
    </section>
  </>;
}

function ServiceExceptions({ query }: { query: Watched<Ready<ListServiceDaysResult>> }) {
  return <section className="card stack" aria-labelledby="overview-exceptions">
    <div className="row spread"><h2 id="overview-exceptions">Service exceptions</h2><a href="#/staff/calendar">Open service calendar</a></div>
    <Part query={query} label="service exceptions">{data => {
      // Dates use each notice's retained zone and the server snapshot, never the office clock.
      const current = data.days.filter(day => day.serviceDate === new Intl.DateTimeFormat("en-CA", {
        timeZone: day.timezone, year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date(data.serverNowMs)));
      return <>
        <p className="muted small">School time zone: {data.serviceTimezone ?? "Not configured"}. Exceptions below apply on the server snapshot&apos;s service day.</p>
        {current.length ? <ul className="staff-overview-list">{current.map(day => <li key={`${day.serviceDate}-${day.timezone}`}>
          <strong>{day.status === "no_service" ? "No service" : `Late start: ${day.lateStartMinutes} min`}</strong>
          <p>{day.notice}</p><p className="muted small">{day.serviceDate} ({day.timezone}) · All routes</p>
        </li>)}</ul> : <p>No matching exception in the returned calendar. This does not confirm normal service.</p>}
        <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={query.receivedAtWallMs} />
      </>;
    }}</Part>
  </section>;
}

function ActiveTrips({ query }: { query: Watched<Ready<StaffTripPageResult>> }) {
  return <section className="card stack" aria-labelledby="overview-trips">
    <div className="row spread"><h2 id="overview-trips">Active trips</h2><a href="#/staff/attendance">Open attendance & trips</a></div>
    <Part query={query} label="active trips">{data => <>
      <p><strong>{pageCount(data.runs.length, data.nextCursor)}</strong> active trips in this snapshot.{data.nextCursor !== null && " First page only; open trips for more."}</p>
      {data.runs.length > 0 && <ul className="staff-overview-list">{data.runs.slice(0, 3).map(run => <li key={run.runId}>
        <a href={`#/staff/attendance/${encodeURIComponent(run.runId)}`}>{run.routeLabel}</a>
        <p className="muted small">{run.busLabel ?? "Bus not named"} · Started {run.startedAtMs === null ? "time unknown" : dateTime(run.startedAtMs)}</p>
      </li>)}</ul>}
      {data.runs.length > 3 && <p className="muted small">Showing 3 of the {data.runs.length} returned trips. Open attendance &amp; trips for the rest.</p>}
      <p className="muted small">Active is the recorded trip state; it does not confirm that the bus is reporting. <a href="#/staff/devices">Check bus contact age</a>.</p>
      <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={query.receivedAtWallMs} />
    </>}</Part>
  </section>;
}

function RequestCount({ query, kind }: { query: Watched<Ready<EnrollmentRequestsPageResult | GuardianLinkRequestsPageResult>>; kind: "enrollment" | "guardians" }) {
  const label = kind === "enrollment" ? "Enrollment" : "Guardian links";
  return <article className="stack-sm"><h3><a href={`#/staff/${kind}`}>{label}</a></h3>
    <Part query={query} label={kind === "enrollment" ? "enrollment requests" : "guardian link requests"}>{data => <>
      <p><strong>{pageCount(data.requests.length, data.nextCursor)}</strong> pending{data.nextCursor !== null && " · first page only"}</p>
      <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={query.receivedAtWallMs} />
    </>}</Part>
  </article>;
}

function DraftCount({ query }: { query: Watched<Ready<DraftInventoryPageResult>> }) {
  return <article className="stack-sm"><h3><a href="#/staff/review">Route review</a></h3>
    <Part query={query} label="route review">{data => {
      return <><p><strong>{pageCount(data.drafts.length, data.nextCursor)}</strong> waiting for review
        {data.nextCursor !== null && " · first page only"}</p>
        <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={query.receivedAtWallMs} />
      </>;
    }}</Part>
  </article>;
}
