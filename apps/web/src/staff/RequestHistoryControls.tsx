import type { ListRoutesResult } from "@itssb/contracts";
import { useState } from "react";
import type { StaffSource } from "./source";
import { type Ready, useStaffQuery } from "./ui";
import { DEFAULT_REQUEST_FILTERS, type RequestPage, type RequestHistory } from "./useRequestHistory";
const STATUS = { pending: "Waiting for review", approved: "Approved", rejected: "Rejected" };

export function RequestHistoryControls<T extends RequestPage>({ history, source, enrollment = false }: {
  history: RequestHistory<T>; source: StaffSource; enrollment?: boolean;
}) {
  const [draft, setDraft] = useState(DEFAULT_REQUEST_FILTERS);
  const [error, setError] = useState("");
  return <>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (draft.fromDate && draft.throughDate && draft.fromDate > draft.throughDate) { setError("The end date must be on or after the start date."); return; }
      setError(""); history.apply({ ...draft });
    }}>
      <div className="row">
        <label>Request status<select aria-label="Request status" value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as typeof draft.status })}>
          {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {enrollment && <RouteFilter source={source} value={draft.routeId} onChange={routeId => setDraft({ ...draft, routeId })} />}
        <label>Submitted from (UTC)<input type="date" value={draft.fromDate} onChange={event => setDraft({ ...draft, fromDate: event.target.value })} /></label>
        <label>Submitted through (UTC)<input type="date" value={draft.throughDate} onChange={event => setDraft({ ...draft, throughDate: event.target.value })} /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button type="submit" className="btn">Apply filters</button>
        <button type="button" className="btn" onClick={() => { setDraft(DEFAULT_REQUEST_FILTERS); setError(""); history.apply(DEFAULT_REQUEST_FILTERS); }}>Clear filters</button>
      </div>
    </form>
    <p className="muted small">Showing {STATUS[history.filters.status].toLowerCase()} · newest submission first · dates use UTC.{history.filters.routeId && " Selected route only."}{history.filters.fromDate && ` From ${history.filters.fromDate}.`}{history.filters.throughDate && ` Through ${history.filters.throughDate}.`}</p>
    <div className="row" aria-label="Request history pages">
      <button type="button" className="btn" disabled={history.page === 1} onClick={history.first}>Newest requests</button>
      <button type="button" className="btn" disabled={history.page === 1} onClick={history.previous}>Newer requests</button>
      <button type="button" className="btn" disabled={history.state.kind !== "ready" || !history.state.value.nextCursor} onClick={history.next}>Older requests</button>
      {history.state.kind === "failed" && <button type="button" className="btn" onClick={history.retry}>Retry history</button>}
    </div>
  </>;
}

function RouteFilter({ source, value, onChange }: { source: StaffSource; value: string; onChange(value: string): void }) {
  const { state } = useStaffQuery<Ready<ListRoutesResult>>(source, "routes:list");
  return <label>Route<select aria-label="Route" value={value} onChange={event => onChange(event.target.value)} disabled={state.kind !== "ready"}>
    <option value="">All routes</option>
    {state.kind === "ready" && state.value.routes.map(route => <option key={route.routeId} value={route.routeId}>{route.label}</option>)}
  </select>{state.kind !== "ready" && <span className="muted small">Route filters unavailable. All-route history remains available.</span>}</label>;
}
