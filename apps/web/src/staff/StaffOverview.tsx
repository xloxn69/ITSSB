import type { EnrollmentRequestsPageResult, GuardianLinkRequestsPageResult, ListDraftsResult, ListServiceDaysResult, StaffTripPageResult } from "@itssb/contracts";
import { dateTime } from "./format";
import type { StaffSource } from "./source";
import { Loaded, type Ready, useNow, useStaffQuery } from "./ui";

function Snapshot({ serverNowMs, receivedAtWallMs }: { serverNowMs: number; receivedAtWallMs: number }) {
  const now = useNow();
  const age = Math.max(0, Math.floor((now - receivedAtWallMs) / 1000));
  return <p className="muted small">Server snapshot: {dateTime(serverNowMs)} · Received {age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`} ago.
    {age >= 60 && " Reload to confirm the current state."}</p>;
}

function pageCount(count: number, nextCursor: string | null) {
  return `${count}${nextCursor !== null ? "+" : ""}`;
}

export function StaffOverview({ source }: { source: StaffSource }) {
  return <>
    <header className="stack-sm"><h1>Overview</h1><p className="muted">Start with service changes, trips and work waiting for review.</p></header>
    <ServiceExceptions source={source} />
    <ActiveTrips source={source} />
    <section className="card stack" aria-labelledby="overview-reviews">
      <h2 id="overview-reviews">Pending reviews</h2>
      <div className="staff-review-grid">
        <RequestCount source={source} kind="enrollment" />
        <RequestCount source={source} kind="guardians" />
        <DraftCount source={source} />
      </div>
    </section>
    <section className="card stack" aria-labelledby="overview-operations">
      <h2 id="overview-operations">Bus and driver operations</h2>
      <p className="muted small">Review contact age for a bus that is not reporting, or check a driver&apos;s operating access.</p>
      <div className="row"><a className="btn" href="#/staff/devices">Buses & devices</a><a className="btn" href="#/staff/drivers">Drivers & grants</a><a className="btn" href="#/staff/diagnostics">Diagnostics</a></div>
    </section>
  </>;
}

function ServiceExceptions({ source }: { source: StaffSource }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<ListServiceDaysResult>>(source, "calendar:listDays");
  return <section className="card stack" aria-labelledby="overview-exceptions">
    <div className="row spread"><h2 id="overview-exceptions">Service exceptions</h2><a href="#/staff/calendar">Open service calendar</a></div>
    <Loaded state={state}>{data => {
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
        <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={receivedAtWallMs} />
      </>;
    }}</Loaded>
  </section>;
}

function ActiveTrips({ source }: { source: StaffSource }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<StaffTripPageResult>>(source, "checkIns:tripPage", { state: "active" });
  return <section className="card stack" aria-labelledby="overview-trips">
    <div className="row spread"><h2 id="overview-trips">Active trips</h2><a href="#/staff/attendance">Open attendance & trips</a></div>
    <Loaded state={state}>{data => <>
      <p><strong>{pageCount(data.runs.length, data.nextCursor)}</strong> active trips in this snapshot.{data.nextCursor !== null && " First page only; open trips for more."}</p>
      {data.runs.length > 0 && <ul className="staff-overview-list">{data.runs.slice(0, 3).map(run => <li key={run.runId}>
        <a href={`#/staff/attendance/${encodeURIComponent(run.runId)}`}>{run.routeLabel}</a>
        <p className="muted small">{run.busLabel ?? "Bus not named"} · Started {run.startedAtMs === null ? "time unknown" : dateTime(run.startedAtMs)}</p>
      </li>)}</ul>}
      {data.runs.length > 3 && <p className="muted small">Showing 3 of the {data.runs.length} returned trips. Open attendance &amp; trips for the rest.</p>}
      <p className="muted small">Active is the recorded trip state; it does not confirm that the bus is reporting. <a href="#/staff/devices">Check bus contact age</a>.</p>
      <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={receivedAtWallMs} />
    </>}</Loaded>
  </section>;
}

function RequestCount({ source, kind }: { source: StaffSource; kind: "enrollment" | "guardians" }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<EnrollmentRequestsPageResult | GuardianLinkRequestsPageResult>>(
    source, kind === "enrollment" ? "enrollment:pageRequests" : "guardianLinks:pageRequests", { status: "pending" });
  const label = kind === "enrollment" ? "Enrollment" : "Guardian links";
  return <article className="stack-sm"><h3><a href={`#/staff/${kind}`}>{label}</a></h3>
    <Loaded state={state}>{data => <>
      <p><strong>{pageCount(data.requests.length, data.nextCursor)}</strong> pending{data.nextCursor !== null && " · first page only"}</p>
      <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={receivedAtWallMs} />
    </>}</Loaded>
  </article>;
}

function DraftCount({ source }: { source: StaffSource }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<ListDraftsResult>>(source, "routes:listDrafts");
  return <article className="stack-sm"><h3><a href="#/staff/review">Route review</a></h3>
    <Loaded state={state}>{data => {
      const count = data.drafts.filter(draft => draft.status === "submitted").length;
      return <><p><strong>{count}{count >= 100 ? "+" : ""}</strong> waiting for review{count >= 100 && " · returned limit"}</p>
        <Snapshot serverNowMs={data.serverNowMs} receivedAtWallMs={receivedAtWallMs} />
      </>;
    }}</Loaded>
  </article>;
}
