import type { RouteRosterResponse } from "@itssb/contracts";
import type { SessionInfo } from "./api.js";
import { formatAge } from "./format.js";
import { h } from "./views.js";

export interface PreparationState {
  data: (RouteRosterResponse & { ageMs: number; remainingMs: number; stale: boolean }) | null;
  receivedAt: number;
  error: string | null;
  loading: boolean;
  assignmentId: string | null;
}

export const emptyPreparation = (): PreparationState => ({ data: null, receivedAt: 0, error: null, loading: false, assignmentId: null });

export interface PreparationController {
  back(): void;
  choose(routeVersionId: string): void;
  reload(): void;
  enrollment(): void;
  details(assignmentId: string | null): void;
}

export function preparationView(session: SessionInfo | null, selected: string | null, state: PreparationState, c: PreparationController, now: number): HTMLElement {
  const elapsed = Math.max(0, now - state.receivedAt);
  const data = state.data?.routeVersionId === selected && elapsed < state.data.remainingMs ? state.data : null;
  const student = data?.students.find(s => s.assignmentId === state.assignmentId);
  const button = (text: string, click: () => void, disabled = false) => h("button", { class: "btn", onclick: click, disabled }, text);
  const direction = data?.direction === "to_school" ? "To school · pickup" : data?.direction === "from_school" ? "From school · drop-off" : "Direction not supplied";
  const choices = (session?.routes ?? []).map(r => h("button", { class: `choice${r.routeVersionId === selected ? " selected" : ""}`, key: r.routeVersionId, onclick: () => c.choose(r.routeVersionId) }, r.label));
  return h("main", { class: "page preparation-page" },
    h("div", { class: "row" }, button(student ? "Back to roster" : "Back", student ? () => c.details(null) : c.back), h("h1", {}, student ? "Route student details" : "Prepare a route")),
    h("p", { class: "muted" }, "Read-only route preparation. No trip has started. Attendance is recorded during a trip."),
    student ? h("div", { class: "card preparation-detail" }, h("h2", {}, student.studentDisplayName), h("p", {}, `${student.stopLabel} · Seat ${student.seatLabel ?? "not assigned"}`), h("p", {}, student.driverNote ?? "No seating note supplied.")) : h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, "Approved route"), h("div", { class: "list choices" }, ...choices),
        h("div", { class: "row" }, button(state.loading ? "Checking…" : "Refresh roster", c.reload, state.loading || selected === null), button("Route enrollment code", c.enrollment, selected === null)),
        h("p", { class: "muted" }, "Enrollment asks school staff to approve a route request. It does not record boarding.")),
      h("div", { class: "card preparation-roster" },
        h("h2", {}, data ? direction : "Route roster"),
        h("p", { class: "muted" }, data ? `${data.students.length} assigned · received ${formatAge(data.ageMs + elapsed)}${data.stale ? " · last saved roster, school server unavailable" : ""}` : state.error ?? (state.loading ? "Checking with the school server…" : selected ? "Refresh to check the roster. Cached authority expired or is unavailable." : "Choose an approved route.")),
        data ? h("div", { class: "list" }, ...data.students.map(s => h("div", { class: "item", key: s.assignmentId },
          h("div", { class: "who" }, h("strong", { class: "name" }, s.studentDisplayName), h("span", { class: "muted" }, `Stop ${s.stopSequence + 1}: ${s.stopLabel} · Seat ${s.seatLabel ?? "not assigned"}`)),
          button("Details", () => c.details(s.assignmentId))))) : null,
        data?.students.length === 0 ? h("p", {}, "No approved students are assigned to this route.") : null,
      )),
  );
}
