import { MAX_INVENTORY_SEARCH_LENGTH, type RouteInventoryPageResult, type RouteSummary } from "@itssb/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { DIRECTION_LABEL } from "./format";
import type { StaffSource } from "./source";
import { Loaded, type Ready } from "./ui";
import { type InventoryPage, type InventoryPages, useInventoryPages } from "./useInventoryPages";

export function InventoryPageControls<T extends InventoryPage>({ inventory, label, search = false }: {
  inventory: InventoryPages<T>; label: string; search?: boolean;
}) {
  const [text, setText] = useState("");
  const { state, page, previous, next, retry, find } = inventory;
  if (state.kind === "access_unavailable") return null;
  const canContinue = state.kind === "ready" && state.value.nextCursor !== null;
  return <>
    {search && <div className="row">
      <label>Search {label.toLowerCase()} by name
        <input type="search" value={text} maxLength={MAX_INVENTORY_SEARCH_LENGTH}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            find({ text });
          }} />
      </label>
      <button type="button" className="btn" onClick={() => find({ text })}>Search</button>
      {inventory.search.text && <button type="button" className="btn" onClick={() => { setText(""); find({}); }}>Clear search</button>}
    </div>}
    <div className="row" aria-label={`${label} pages`}>
      <button type="button" className="btn" aria-label={`Previous ${label.toLowerCase()} page`} disabled={page === 1} onClick={previous}>Previous page</button>
      <button type="button" className="btn" aria-label={`Next ${label.toLowerCase()} page`} disabled={!canContinue} onClick={next}>Next page</button>
      {state.kind === "failed" && <button type="button" className="btn" onClick={retry}>Retry page</button>}
    </div>
    {state.kind === "ready" && <p className="small muted" role="status">
      Page {page} · {canContinue ? "More results available" : "End of results"}
    </p>}
  </>;
}

export function InventoryPageContent<T extends InventoryPage>({ inventory, children }: {
  inventory: InventoryPages<T>; children: (value: T) => ReactNode;
}) {
  const { state } = inventory;
  return state.kind === "refused" ? <p className="error-text" role="alert">{state.message}</p>
    : <Loaded state={state}>{children}</Loaded>;
}

export function RoutePicker({ source, label, empty, selection, onChange, approvedOnly = false }: {
  source: StaffSource; label: string; empty: string; selection: RouteSummary | null;
  onChange: (route: RouteSummary | null) => void; approvedOnly?: boolean;
}) {
  const inventory = useInventoryPages<Ready<RouteInventoryPageResult>>(source, "routes:page", "routes");
  const denied = inventory.state.kind === "access_unavailable";
  useEffect(() => {
    if (denied && selection) onChange(null);
  }, [denied, selection, onChange]);
  const routes = inventory.state.kind === "ready"
    ? inventory.state.value.routes.filter(route => !approvedOnly || route.currentVersion !== null)
    : [];
  // Keep an explicitly chosen route while the staff member pages or searches.
  const isOffPage = !denied && selection && !routes.some(route => route.routeId === selection.routeId);
  return <div className="stack-sm">
    <label>{label}<select value={denied ? "" : selection?.routeId ?? ""} disabled={denied}
      onChange={event => onChange(routes.find(route => route.routeId === event.target.value) ?? null)}>
      <option value="">{empty}</option>
      {isOffPage && <option value={selection.routeId}>{selection.label} · {DIRECTION_LABEL[selection.direction]}</option>}
      {routes.map(route => <option key={route.routeId} value={route.routeId}>{route.label} · {DIRECTION_LABEL[route.direction]}</option>)}
    </select></label>
    <InventoryPageControls inventory={inventory} label="Routes" search />
    <InventoryPageContent inventory={inventory}>{() => routes.length === 0
      ? <p className="muted small">No {approvedOnly ? "approved " : ""}routes on this page.</p>
      : null}</InventoryPageContent>
  </div>;
}
