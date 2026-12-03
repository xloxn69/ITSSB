import { familyStudentTitle } from "../tracking/assignmentChoices";
import { dateTime } from "../staff/format";
import type { TrackContext } from "../tracking/store";
import { RouteMap } from "./RouteMap";
import { walkingDirectionsUrl } from "./routeLinks";

/**
 * My route and stop (docs/06 I13/I14 on the web): the approved route and the
 * assigned stop, read-only, with no bus. The live bus is in the trip above.
 */
export function RouteDetails({ context }: { context: TrackContext }) {
  const route = context.route;
  if (!route || context.routeNeedsConfirmation) return null;
  const stop = route.assignedStop;
  const direction = context.assignment.direction;
  const stopTitle = direction === "to_school" ? "Pickup stop" : direction === "from_school" ? "Drop-off stop" : "Assigned stop";
  return (
    <details className="card stack">
      <summary>
        <strong>My route and stop</strong>
      </summary>
      <RouteMap route={route} position={null} dimBus={false} busLabel="" positionAge={null} />
      <dl className="stack" style={{ gap: "var(--space-xs)", margin: 0 }}>
        <div>
          <dt className="muted small">Student</dt>
          <dd>{familyStudentTitle(context.assignment)}</dd>
        </div>
        <div>
          <dt className="muted small">Route</dt>
          <dd>{route.routeLabel}</dd>
        </div>
        <div>
          <dt className="muted small">{stopTitle}</dt>
          <dd>{stop.label}</dd>
        </div>
      </dl>
      {route.stopChange && <p className="small">
        School changed this stop from {route.stopChange.previousStopLabel} to {stop.label} on {dateTime(route.stopChange.effectiveAtMs)}.
        Earlier trip records keep their original stop.
      </p>}
      <div className="stack" style={{ gap: "var(--space-xs)" }}>
        <strong>School stop instructions</strong>
        <p>{stop.instructions?.trim() || "No stop instructions from the school yet."}</p>
      </div>
      <details>
        <summary>Ask the school about this stop</summary>
        <p><a href="#/help">Contact your school's office</a> to review your approved stop.</p>
        <p className="muted small">This page doesn't change your approved assignment.</p>
      </details>
      <p className="muted small">The line is the route your school approved, not driving directions.</p>
      <p>
        <a className="btn" href={walkingDirectionsUrl(stop)} target="_blank" rel="noopener noreferrer">
          Walking directions in Google Maps
        </a>
      </p>
      <p className="muted small">Google Maps plans the walk. ITSSB doesn't check the path or how long it takes.</p>
    </details>
  );
}
