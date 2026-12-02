import type { RouteRosterResponse } from "@itssb/contracts";
import type { SessionInfo } from "./api.js";
import { formatAge } from "./format.js";
import { assignedStops, rosterSearch } from "./students.js";
import { textKeyboard } from "./textEntry.js";
import { h } from "./views.js";

interface PreparationQuery {
  nameOrSeat: string;
  stopId: string | null;
  notesOnly: boolean;
}

const emptyQuery = (): PreparationQuery => ({ nameOrSeat: "", stopId: null, notesOnly: false });

export interface PreparationState {
  data: (RouteRosterResponse & { ageMs: number; remainingMs: number; stale: boolean }) | null;
  receivedAt: number;
  error: string | null;
  loading: boolean;
  assignmentId: string | null;
  panel: "roster" | "filters" | "search";
  query: PreparationQuery;
}

export const emptyPreparation = (): PreparationState => ({
  data: null, receivedAt: 0, error: null, loading: false, assignmentId: null, panel: "roster", query: emptyQuery(),
});

export function preparationExpired(state: PreparationState, now: number): boolean {
  return state.data !== null && now - state.receivedAt >= state.data.remainingMs;
}

export interface PreparationController {
  back(): void;
  choose(routeVersionId: string): void;
  reload(): void;
  enrollment(): void;
  details(assignmentId: string | null): void;
  panel(panel: PreparationState["panel"]): void;
  filter(query: Partial<PreparationQuery>): void;
}

const button = (text: string, click: () => void, disabled = false) =>
  h("button", { class: "btn", onclick: click, disabled }, text);

function preparationTools(data: RouteRosterResponse, state: PreparationState, c: PreparationController,
  rosterContext: string): HTMLElement {
  const showRoster = () => c.panel("roster");
  if (state.panel === "search") {
    return h("main", { class: "page roster-search" },
      h("div", { class: "row" }, button("Back", () => c.panel("filters")), h("h1", {}, "Find a student or seat"),
        button("Show matches", showRoster), button("Clear search", () => c.filter({ nameOrSeat: "" }))),
      h("p", { class: "muted" }, rosterContext),
      textKeyboard(state.query.nameOrSeat, nameOrSeat => c.filter({ nameOrSeat }), 100, "preparation-search", "Student name or seat"));
  }
  const choice = (text: string, selected: boolean, action: () => void, key = text) => {
    const control = h("button", { class: `choice${selected ? " selected" : ""}`, onclick: action, key }, text);
    control.setAttribute("aria-pressed", String(selected));
    return control;
  };
  return h("main", { class: "page roster-filters" },
    h("div", { class: "row" }, button("Back", showRoster), h("h1", {}, "Find and filter route students")),
    h("div", { class: "row" }, button("Search name or seat", () => c.panel("search")),
      button("Clear all filters", () => { c.filter(emptyQuery()); showRoster(); }), button("Show students", showRoster)),
    h("p", { class: "muted" }, rosterContext),
    h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, "Operational notes"),
        choice("All students", !state.query.notesOnly, () => c.filter({ notesOnly: false })),
        choice("Notes to review", state.query.notesOnly, () => c.filter({ notesOnly: true }))),
      h("div", { class: "card" }, h("h2", {}, "Assigned stop"),
        h("div", { class: "list" },
          choice("Any stop", state.query.stopId === null, () => c.filter({ stopId: null }), "any-stop"),
          ...assignedStops(data.students).map(stop => choice(`Stop ${stop.stopSequence + 1}: ${stop.stopLabel}`,
            state.query.stopId === stop.stopId, () => c.filter({ stopId: stop.stopId }), stop.stopId))))));
}

export function preparationView(session: SessionInfo | null, selected: string | null, state: PreparationState, c: PreparationController, now: number): HTMLElement {
  const elapsed = Math.max(0, now - state.receivedAt);
  const data = state.data?.routeVersionId === selected && !preparationExpired(state, now) ? state.data : null;
  const matches = rosterSearch(state.query.nameOrSeat);
  const students = data?.students.filter(student =>
    (state.query.stopId === null || student.stopId === state.query.stopId)
    && (!state.query.notesOnly || Boolean(student.driverNote?.trim()))
    && matches(`${student.studentDisplayName} ${student.seatLabel ?? ""}`),
  ) ?? [];
  const student = data?.students.find(s => s.assignmentId === state.assignmentId);
  const direction = data?.direction === "to_school" ? "To school · pickup" : data?.direction === "from_school" ? "From school · drop-off" : "Direction not supplied";
  const freshness = data
    ? `Received ${formatAge(data.ageMs + elapsed)}${data.stale ? " · last saved roster, school server unavailable" : ""}`
    : "";
  if (data && state.panel !== "roster") return preparationTools(data, state, c, `${direction} · ${freshness}`);
  const matching = data && students.length !== data.students.length ? `${students.length} matching · ` : "";
  const rosterStatus = data ? `${matching}${data.students.length} assigned · ${freshness}`
    : state.error ?? (state.loading ? "Checking with the school server…"
      : selected ? "Refresh to check the roster. Cached authority expired or is unavailable." : "Choose an approved route.");
  const choices = (session?.routes ?? []).map(r => h("button", { class: `choice${r.routeVersionId === selected ? " selected" : ""}`, key: r.routeVersionId, onclick: () => c.choose(r.routeVersionId) }, r.label));
  return h("main", { class: "page preparation-page" },
    h("div", { class: "row" }, button(student ? "Back to roster" : "Back", student ? () => c.details(null) : c.back), h("h1", {}, student ? "Route student details" : "Prepare a route"),
      data && !student ? button("Find / filter", () => c.panel("filters")) : null),
    h("p", { class: "muted" }, "Read-only route preparation. No trip has started. Attendance is recorded during a trip."),
    student ? h("div", { class: "card preparation-detail" }, h("h2", {}, student.studentDisplayName),
      h("p", { class: "muted" }, `${direction} · ${freshness}`), h("p", {}, `${student.stopLabel} · Seat ${student.seatLabel ?? "not assigned"}`), h("p", {}, student.driverNote ?? "No seating note supplied.")) : h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, "Approved route"), h("div", { class: "list choices" }, ...choices),
        h("div", { class: "row" }, button(state.loading ? "Checking…" : "Refresh roster", c.reload, state.loading || selected === null), button("Route enrollment code", c.enrollment, selected === null)),
        h("p", { class: "muted" }, "Enrollment asks school staff to approve a route request. It does not record boarding.")),
      h("div", { class: "card preparation-roster" },
        h("h2", {}, data ? direction : "Route roster"),
        h("p", { class: "muted" }, rosterStatus),
        data ? h("div", { class: "list" }, ...students.map(s => h("div", { class: "item", key: s.assignmentId },
          h("div", { class: "who" }, h("strong", { class: "name" }, s.studentDisplayName), h("span", { class: "muted" }, `Stop ${s.stopSequence + 1}: ${s.stopLabel} · Seat ${s.seatLabel ?? "not assigned"}`)),
          button("Details", () => c.details(s.assignmentId))))) : null,
        data?.students.length === 0 ? h("p", {}, "No approved students are assigned to this route.")
          : data && students.length === 0 ? h("p", {}, "No students match these filters.") : null,
      )),
  );
}
