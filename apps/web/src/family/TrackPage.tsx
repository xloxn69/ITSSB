import { useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { useTick } from "./useTick";
import {
  capturedTime,
  currentNotices,
  dimsMarker,
  etaView,
  livePresentation,
  noTripCopy,
  showsMarker,
  statusCopy,
  stopProgressText,
  whileDisconnected,
} from "../tracking/presentation";
import { connectionNotice, reverifyOnForeground, type TrackContext, type TrackStore } from "../tracking/store";
import type { ServiceNotice, TrackedRun } from "../tracking/model";
import type { ServerClock } from "../tracking/clock";
import { reportedDelayView } from "../tracking/delay";
import { tripNow } from "../tracking/alertDetail";
import { AlertsStore } from "../tracking/alerts";
import { AlertsPanel } from "./AlertsPanel";
import { ServiceNoticeContent } from "./ServiceNoticeContent";
import { RouteMap } from "./RouteMap";
import { RouteDetails } from "./RouteDetails";
import { childTrips, directionTitle, tripTitle } from "../tracking/assignmentChoices";

import type { FamilySource } from "./familySource";
import { FamilyTripRecords } from "./FamilyTripRecords";
import { FamilyTrackDestination } from "./FamilyTrackDestination";
import { FamilyFirstUse } from "./FamilyFirstUse";

function useStore(store: TrackStore) {
  // The store replaces `state` on every change, so its identity is the snapshot.
  return useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.state,
  );
}

/** Family tracking (docs/06 I09/I10/I12/I25–I28 on the web). */
export function TrackPage({ store, onSignIn, familySource }: {
  store: TrackStore; onSignIn: () => void; familySource?: FamilySource;
}) {
  const state = useStore(store);
  const destination = useContext(FamilyTrackDestination);
  const settings = destination === "alert-settings";
  const records = destination === "trip-records";
  const alerts = useMemo(() => new AlertsStore(store.source), [store]);
  useEffect(() => () => alerts.stop(), [alerts]);
  useEffect(() => {
    if (state.kind === "session_expired") alerts.stop();
    else if (store.assignmentsConfirmed) alerts.retainAssignments(store.assignments.map(a => a.assignmentId));
  }, [alerts, store.assignments, store.assignmentsConfirmed, state.kind]);
  const notice = connectionNotice(state, store.connectionLost);
  const children = childTrips(store.assignments);
  const selectedChild = children.find(child => child.trips.some(a => a.assignmentId === store.selectedAssignmentId));
  const selectedTrip = selectedChild?.trips.find(a => a.assignmentId === store.selectedAssignmentId);
  const hasTrip = state.kind === "tracking" || state.kind === "no_active_run";
  const receipt = hasTrip && !settings && familySource ? <FamilyTripRecords key={state.context.assignment.assignmentId}
    source={familySource} assignment={state.context.assignment} history={records}
    expectedRunId={state.kind === "tracking" ? state.run.runId : null} connectionLost={store.connectionLost} /> : null;

  useEffect(() => {
    store.start();
    const stopReverifying = reverifyOnForeground(store, document, window);
    return () => {
      stopReverifying();
      store.stop();
    };
  }, [store]);

  return (
    <div className="stack">
      {children.length > 1 && (
        <div className="switcher" role="group" aria-label="Choose a child">
          {children.map((child) => (
            <button
              key={child.key}
              type="button"
              className="chip"
              aria-pressed={child.key === selectedChild?.key}
              onClick={() => store.select(child.trips[0]!.assignmentId)}
            >
              {child.label}
            </button>
          ))}
        </div>
      )}
      {selectedChild && store.assignments.length > 1 && <div className="stack">
        <p>{selectedChild.label} · Choose a trip</p>
        <div className="switcher" role="group" aria-label={`Choose a trip for ${selectedChild.label}`}>
          {selectedChild.trips.map(a => <button key={a.assignmentId} type="button" className="chip"
            aria-pressed={a.assignmentId === store.selectedAssignmentId} onClick={() => store.select(a.assignmentId)}>
            {tripTitle(a, selectedChild.trips)}
          </button>)}
        </div>
      </div>}
      {notice === "banner" && (
        <p className="card status" role="status">
          <span className="dot tone-stale" aria-hidden />
          <span>{settings || records ? "Connection lost. Reconnecting… Trip updates can't be confirmed."
            : "Connection lost. Reconnecting… The bus position below keeps aging until updates return."}</span>
        </p>
      )}
      {settings && <header className="stack-sm">
        <h1>{selectedChild?.label ?? "Your trip"}</h1>
        {selectedTrip && <p className="muted">{directionTitle(selectedTrip)} · {selectedTrip.routeLabel} · Stop: {selectedTrip.stopLabel}</p>}
        <p>Alert choices apply to this child's selected trip. An unconfirmed change may already be saved.</p>
      </header>}
      {records && hasTrip ? receipt : <div hidden={settings && hasTrip}><div className="stack">
      {(() => {
        if (notice === "replace") {
          return <>
            <Message
              title="Can't confirm your trip right now"
              detail="The connection to the tracking service was lost. Reconnecting… Your trip status will show again once it's back."
              busy
            />
            {receipt}
          </>;
        }
        switch (state.kind) {
          case "loading":
            return <Message title={records ? "Finding your trips…" : "Finding your bus…"} detail="Loading your approved trip." busy />;
          case "no_active_run":
            return <NoTrip childLabel={selectedChild?.label ?? state.context.assignment.studentDisplayName} context={state.context} clock={state.clock} connectionLost={store.connectionLost} receipt={receipt} />;
          case "access_unavailable":
            if (familySource && !settings && !records && store.assignmentsConfirmed && store.assignments.length === 0
                && !store.requestedTripUnavailable) {
              return <FamilyFirstUse source={familySource} />;
            }
            return (
              <Message
                title={store.requestedTripUnavailable ? "Trip no longer available" : "Tracking not available"}
                detail={store.requestedTripUnavailable
                  ? "This trip is no longer available for your account. Choose your current approved trips."
                  : "Your account isn't linked to an approved route. Your school can approve it."}
              >
                {store.requestedTripUnavailable && <button type="button" className="btn" onClick={() => store.retry()}>
                  Show my current trips
                </button>}
                <a className="small" href="#/join-staff">
                  Have a staff invitation code?
                </a>
              </Message>
            );
          case "session_expired":
            return (
              <Message title="Signed out" detail="Your session ended. Sign in again to see your bus.">
                <button type="button" className="btn btn-primary" onClick={onSignIn}>
                  Sign in
                </button>
              </Message>
            );
          case "failed":
            return (
              <Message title="Something went wrong" detail={state.message}>
                <button type="button" className="btn" onClick={() => store.retry()}>
                  Try again
                </button>
              </Message>
            );
          case "tracking":
            return (
              <Tracking
                childLabel={selectedChild?.label ?? state.context.assignment.studentDisplayName}
                context={state.context}
                run={state.run}
                clock={state.clock}
                connectionLost={store.connectionLost}
                receipt={receipt}
              />
            );
        }
      })()}
      </div></div>}
      {!records && hasTrip && (
        <>
          <AlertsPanel
            store={alerts}
            assignmentId={state.context.assignment.assignmentId}
            trip={tripNow(state, store.connectionLost)}
            settings={settings}
          />
          {!settings && <RouteDetails context={state.context} />}
        </>
      )}
    </div>
  );
}

function ContextHeader({ context, childLabel }: { context: TrackContext; childLabel: string }) {
  const a = context.assignment;
  return (
    <header className="stack" style={{ gap: "var(--space-xs)" }}>
      <h1>{childLabel}</h1>
      <p className="muted">
        {directionTitle(a)} · {a.routeLabel} · {context.routeNeedsConfirmation ? "Last confirmed stop" : "Stop"}: {a.stopLabel}
      </p>
    </header>
  );
}

/** I19/I27: today's cancelled or completed trip, a calendar notice, or no trip. No bus marker. */
function NoTrip({ context, clock, connectionLost, childLabel, receipt }: {
  context: TrackContext; clock: ServerClock; connectionLost: boolean; childLabel: string; receipt: React.ReactNode;
}) {
  const now = useTick();
  const notices = connectionLost ? context.notices : currentNotices(context.notices, clock, now);
  const copy = noTripCopy(notices, undefined, { connectionLost, receivedAtWallMs: context.receivedAtWallMs });
  // A calendar notice under a cancellation or completion, which takes the card's title.
  const extra = notices.endedRun ? notices.serviceNotice : null;
  return (
    <>
      <section id="current-trip" tabIndex={-1} className="card stack trip-summary" aria-label="Current trip">
        <ContextHeader context={context} childLabel={childLabel} />
        <div className="stack-sm" aria-live="polite" aria-atomic="true">
          <h2>{copy.title}</h2>
          <p className="muted">{copy.detail}</p>
          {copy.age && <p className="muted small age">{copy.age}</p>}
        </div>
        {!connectionLost && <p className="small">{notices.endedRun?.state === "cancelled"
          ? "Check with your school for travel arrangements."
          : notices.endedRun?.state === "completed"
            ? "Check back here for your next trip."
            : notices.serviceNotice?.status === "no_service"
              ? "Check with your school if you need help with travel today."
              : "Check back here for updates when the trip starts."}</p>}
      </section>
      {receipt}
      {extra && <NoticeCard notice={extra} historical={connectionLost} />}
    </>
  );
}

function NoticeCard({ notice, historical = false }: { notice: ServiceNotice; historical?: boolean }) {
  return (
    <section className="card stack" style={{ gap: "var(--space-xs)" }} aria-live="polite">
      <p className="muted small">{historical ? "Last school notice" : "From your school"}</p>
      <ServiceNoticeContent notice={notice} historical={historical} />
    </section>
  );
}

function Tracking({
  childLabel,
  context,
  run,
  clock,
  connectionLost,
  receipt,
}: {
  context: TrackContext;
  childLabel: string;
  run: TrackedRun;
  clock: ServerClock;
  connectionLost: boolean;
  receipt: React.ReactNode;
}) {
  const now = useTick();
  const presentation = whileDisconnected(livePresentation(run, clock, now), connectionLost);
  const copy = statusCopy(presentation, run, clock, now);
  const marker = showsMarker(presentation) ? run.position : null;
  // Only while the bus is live: never while disconnected, stale, or without a GPS fix.
  const eta = !connectionLost && !context.routeNeedsConfirmation && presentation.kind === "live" ? etaView(run, clock, now) : null;
  const progress = context.routeNeedsConfirmation ? null : stopProgressText(run, presentation);
  const { serviceNotice } = currentNotices(context.notices, clock, now);
  const delay = reportedDelayView(run, clock, now);
  return (
    <>
      <section id="current-trip" tabIndex={-1} className="card stack trip-summary" aria-label="Current trip">
        <ContextHeader context={context} childLabel={childLabel} />
        <div className="status">
          <span className={`dot tone-${copy.tone}`} aria-hidden />
          <div className="stack-sm">
            <div className="stack-sm" aria-live="polite" aria-atomic="true">
              <h2>{copy.title}</h2>
              <p>{copy.detail}</p>
            </div>
            {copy.age && <p className="muted age">{copy.age}</p>}
            <p className={progress ? undefined : "empty-announcement"} aria-live="polite" aria-atomic="true">{progress}</p>
            <p className={delay ? "age" : "age empty-announcement"}>
              <span aria-live="polite" aria-atomic="true">{delay?.description}</span>
              {delay && <> — {delay.age}</>}
            </p>
          </div>
        </div>
        <div className={eta ? "stack-sm trip-estimate" : "empty-announcement"}>
          <div className="stack-sm" aria-live="polite" aria-atomic="true">
            {eta && <>
              <p className="muted small">Estimated arrival at your stop</p>
              <h2>{eta.headline}</h2>
              <p>Around <span className="age">{eta.arrivalText}</span></p>
            </>}
          </div>
          {eta && <p className="muted small age">{eta.madeText}. Estimates can change.</p>}
        </div>
        <div className={serviceNotice ? "stack-sm" : "empty-announcement"} aria-live="polite" aria-atomic="true">
          {serviceNotice && <>
            <p className="muted small">From your school</p>
            <ServiceNoticeContent notice={serviceNotice} />
          </>}
        </div>
      </section>
      {receipt}
      <div className="track-grid">
        <section className="card" aria-label="Route map">
          {context.route ? (
            <RouteMap route={context.route} position={marker} dimBus={connectionLost || dimsMarker(presentation)}
              busLabel={run.busLabel} positionAge={copy.age} stopIsHistorical={context.routeNeedsConfirmation} />
          ) : (
            <p className="muted">The route drawing isn't available. The trip details are shown here.</p>
          )}
        </section>
        <section className="card">
          <dl className="facts">
            <dt>Bus</dt><dd>{run.busLabel}</dd>
            <dt>{context.routeNeedsConfirmation ? "Last confirmed stop" : "Your stop"}</dt><dd>{run.assignedStop.label}</dd>
            {marker && <>
              <dt>Reported at</dt><dd className="age">{capturedTime(marker.capturedAtMs)}</dd>
            </>}
          </dl>
        </section>
      </div>
    </>
  );
}

function Message({
  title,
  detail,
  busy,
  children,
}: {
  title: string;
  detail: string;
  busy?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section className="card message" aria-busy={busy}>
      <div className="message-icon" aria-hidden>
        {busy ? "…" : "i"}
      </div>
      <h2>{title}</h2>
      <p className="muted">{detail}</p>
      {children}
    </section>
  );
}
