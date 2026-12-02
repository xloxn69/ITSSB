import { inventorySearchRunnable, MAX_INVENTORY_SEARCH_LENGTH, MAX_STUDENT_NAME_LENGTH, type DevicePageResult, type StudentDirectoryResult, type StaffTripBusChoicesResult, type StaffTripRouteChoicesResult } from "@itssb/contracts";
import { useId, useRef, useState } from "react";
import { DIRECTION_LABEL } from "./format";
import type { StaffSource } from "./source";
import { Empty, Loaded, type Ready } from "./ui";
import { useInventoryPages } from "./useInventoryPages";
import type { TripFilterChoice, TripFilterKind, TripFilterScope } from "./useTripHistory";

const filterLabels = { route: "Route version", bus: "Bus", student: "Student" } as const;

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
    <div className="row" role="group" aria-label="Route, bus and student filters">
      {(Object.keys(filterLabels) as TripFilterKind[]).map(kind => (
        <div className="row" key={kind}>
          <button className="btn" type="button" aria-expanded={picker === kind}
            aria-controls={picker === kind ? panelId : undefined} onClick={e => {
              trigger.current = e.currentTarget;
              setPicker(picker === kind ? null : kind);
            }}>
            {scope[kind] ? `${kind === "bus" && !scope[kind].byRecordedName ? "Device" : filterLabels[kind]}: ${scope[kind].label}` : `Choose ${filterLabels[kind].toLowerCase()}`}
            {kind !== "bus" && scope[kind] && <small className="muted"> · Ref {scope[kind].id}</small>}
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

type ChoicePage = Ready<StaffTripRouteChoicesResult | StaffTripBusChoicesResult | DevicePageResult | StudentDirectoryResult>;

function TripContextPicker({ id, source, kind, onChoose, onClose }: {
  id: string;
  source: StaffSource;
  kind: TripFilterKind;
  onChoose: (choice: TripFilterChoice) => void;
  onClose: () => void;
}) {
  const route = kind === "route";
  const student = kind === "student";
  const [problem, setProblem] = useState(false);
  const [busMode, setBusMode] = useState<"recorded" | "device">("recorded");
  const recorded = kind === "bus" && busMode === "recorded";
  const title = route ? "Find a route version" : student ? "Find a student" : "Find a bus";
  const pages = useInventoryPages<ChoicePage>(source,
    route ? "checkIns:tripRouteChoices" : student ? "students:page" : recorded ? "checkIns:tripBusChoices" : "fleet:pageDevices",
    route ? "versions" : student ? "students" : recorded ? "names" : "devices");

  function choices(page: ChoicePage): (TripFilterChoice & { reference?: string; detail?: string })[] {
    if ("versions" in page) return page.versions.map(version => ({
      id: version.routeVersionId,
      label: [version.label, version.direction ? DIRECTION_LABEL[version.direction] : "Direction unrecorded",
        version.versionNumber == null ? "Unnumbered version" : `Version ${version.versionNumber}`,
        version.terminalStopLabel ? `Ends at ${version.terminalStopLabel}` : null].filter(Boolean).join(" · "),
      reference: version.routeVersionId,
    }));
    if ("names" in page) return page.names.map(({ label }) => ({ id: label, label, byRecordedName: true }));
    if ("students" in page) return page.students.map(person => {
      const assignments = person.assignments.filter(assignment => assignment.status === "approved");
      return {
        id: person.studentId,
        label: person.displayName,
        reference: person.studentId,
        ...(assignments.length ? { detail: "Current: " + assignments.map(assignment =>
          `${assignment.routeLabel}, ${assignment.stopLabel}`).join("; ") } : {}),
      };
    });
    return page.devices.map(device => ({
      id: device.deviceId,
      label: [device.busLabel, device.label, device.revoked ? "Retired" : null].filter(Boolean).join(" · "),
    }));
  }

  const { state } = pages;
  return <section id={id} className="card stack-sm" aria-label={title}>
    <div className="row spread">
      <h2>{title}</h2>
      <button className="btn" type="button" onClick={onClose}>Close search</button>
    </div>
    {kind === "bus" && <label>Search by
      <select value={busMode} onChange={event => {
        setBusMode(event.target.value === "device" ? "device" : "recorded");
        setProblem(false);
        pages.find({});
      }}>
        <option value="recorded">Bus name when start was accepted</option>
        <option value="device">Device name, including retired devices</option>
      </select>
    </label>}
    <form className="row" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const text = String(form.get("text") ?? "");
      const valid = student ? text.trim().length !== 1 : inventorySearchRunnable(text);
      setProblem(!valid);
      if (valid) pages.find({ text });
    }}>
      <label>{route ? "Route name" : student ? "Student name" : recorded ? "Recorded bus name" : "Device name"}
        <input key={busMode} type="search" name="text" maxLength={student ? MAX_STUDENT_NAME_LENGTH : MAX_INVENTORY_SEARCH_LENGTH}
          onChange={() => setProblem(false)} />
      </label>
      <button className="btn" type="submit">Search {route ? "routes" : student ? "students" : "buses"}</button>
    </form>
    {problem && <p role="alert">{student ? "Enter at least two characters to search." : "Enter a name with letters or numbers and at most sixteen words."}</p>}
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
            <li key={choice.id}>
              <button className="btn" type="button" aria-describedby={choice.detail ? `${id}-${choice.id}` : undefined}
                onClick={() => onChoose(choice)}>
                {choice.label}
                {choice.reference && <small className="muted"> · Ref {choice.reference}</small>}
              </button>
              {choice.detail && <div id={`${id}-${choice.id}`} className="small muted">{choice.detail}</div>}
            </li>
          ))}</ul> : <Empty text={page.nextCursor ? "This page has no choices. More results are available." : "No matching choices."} />}
          <div className="row" aria-label="Choice pages">
            <button className="btn" type="button" disabled={pages.page === 1} onClick={pages.previous}>Previous choices</button>
            <button className="btn" type="button" disabled={!page.nextCursor} onClick={pages.next}>More choices</button>
          </div>
        </>;
      }}</Loaded>}
  </section>;
}
