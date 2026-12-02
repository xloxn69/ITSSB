import { inventorySearchRunnable, MAX_INVENTORY_SEARCH_LENGTH, type DevicePageResult, type StaffTripRouteChoicesResult } from "@itssb/contracts";
import { useId, useRef, useState } from "react";
import { DIRECTION_LABEL } from "./format";
import type { StaffSource } from "./source";
import { Empty, Loaded, type Ready } from "./ui";
import { useInventoryPages } from "./useInventoryPages";
import type { TripFilterChoice, TripFilterKind, TripFilterScope } from "./useTripHistory";

const filterLabels = { route: "Route version", bus: "Bus" } as const;

export function TripContextFilters({ source, scope, onChoose }: {
  source: StaffSource;
  scope: TripFilterScope;
  onChoose: (kind: TripFilterKind, choice?: TripFilterChoice) => void;
}) {
  const [picker, setPicker] = useState<TripFilterKind | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();

  function close() {
    setPicker(null);
    trigger.current?.focus();
  }

  return <div className="trip-context-filters stack-sm">
    <div className="row" role="group" aria-label="Route and bus filters">
      {(Object.keys(filterLabels) as TripFilterKind[]).map(kind => (
        <div className="row" key={kind}>
          <button className="btn" type="button" aria-expanded={picker === kind}
            aria-controls={picker === kind ? panelId : undefined} onClick={e => {
              trigger.current = e.currentTarget;
              setPicker(picker === kind ? null : kind);
            }}>
            {scope[kind] ? `${filterLabels[kind]}: ${scope[kind].label}` : `Choose ${filterLabels[kind].toLowerCase()}`}
          </button>
          {scope[kind] && <button className="btn" type="button" onClick={e => {
            const pickerButton = e.currentTarget.previousElementSibling;
            onChoose(kind);
            if (pickerButton instanceof HTMLButtonElement) pickerButton.focus();
          }}>Clear {filterLabels[kind].toLowerCase()}</button>}
        </div>
      ))}
    </div>
    {picker && <TripContextPicker key={picker} id={panelId} source={source} kind={picker}
      onClose={close} onChoose={choice => { onChoose(picker, choice); close(); }} />}
  </div>;
}

type ChoicePage = Ready<StaffTripRouteChoicesResult | DevicePageResult>;

function TripContextPicker({ id, source, kind, onChoose, onClose }: {
  id: string;
  source: StaffSource;
  kind: TripFilterKind;
  onChoose: (choice: TripFilterChoice) => void;
  onClose: () => void;
}) {
  const route = kind === "route";
  const [problem, setProblem] = useState(false);
  const pages = useInventoryPages<ChoicePage>(source, route ? "checkIns:tripRouteChoices" : "fleet:pageDevices",
    route ? "versions" : "devices");

  function choices(page: ChoicePage): TripFilterChoice[] {
    if ("versions" in page) return page.versions.map(version => ({
      id: version.routeVersionId,
      label: [version.label, version.direction ? DIRECTION_LABEL[version.direction] : "Direction unrecorded",
        version.versionNumber == null ? "Unnumbered version" : `Version ${version.versionNumber}`].join(" · "),
    }));
    return page.devices.map(device => ({
      id: device.deviceId,
      label: [device.busLabel, device.label, device.revoked ? "Retired" : null].filter(Boolean).join(" · "),
    }));
  }

  const { state } = pages;
  return <section id={id} className="card stack-sm" aria-label={route ? "Find a route version" : "Find a bus"}>
    <div className="row spread">
      <h2>{route ? "Find a route version" : "Find a bus"}</h2>
      <button className="btn" type="button" onClick={onClose}>Close search</button>
    </div>
    <form className="row" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const text = String(form.get("text") ?? "");
      const valid = inventorySearchRunnable(text);
      setProblem(!valid);
      if (valid) pages.find({ text, ...(route ? {} : { field: String(form.get("field") ?? "busLabel") }) });
    }}>
      <label>{route ? "Route name" : "Bus or device name"}
        <input type="search" name="text" maxLength={MAX_INVENTORY_SEARCH_LENGTH} onChange={() => setProblem(false)} />
      </label>
      {!route && <label>Search by
        <select name="field"><option value="busLabel">Bus name</option><option value="label">Device name</option></select>
      </label>}
      <button className="btn" type="submit">Search {route ? "routes" : "buses"}</button>
    </form>
    {problem && <p role="alert">Enter a name with letters or numbers and at most sixteen words.</p>}
    {state.kind === "refused" ? <p role="status">{state.message}</p>
      : state.kind === "failed" ? <div className="stack-sm">
        <p role="status">Couldn't load choices.</p>
        <button className="btn" type="button" onClick={pages.retry}>Retry choices</button>
      </div>
      : <Loaded state={state}>{page => {
        const options = choices(page);
        return <>
          {pages.search.text && <p className="muted small">Results for {pages.search.text}</p>}
          {options.length ? <ul className="staff-overview-list">{options.map(choice => (
            <li key={choice.id}><button className="btn" type="button" onClick={() => onChoose(choice)}>{choice.label}</button></li>
          ))}</ul> : <Empty text={page.nextCursor ? "This page has no choices. More results are available." : "No matching choices."} />}
          <div className="row" aria-label="Choice pages">
            <button className="btn" type="button" disabled={pages.page === 1} onClick={pages.previous}>Previous choices</button>
            <button className="btn" type="button" disabled={!page.nextCursor} onClick={pages.next}>More choices</button>
          </div>
        </>;
      }}</Loaded>}
  </section>;
}
