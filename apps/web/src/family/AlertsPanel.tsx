import { APPROACHING_MINUTES_MAX, APPROACHING_MINUTES_MIN } from "@itssb/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { isTripUpdate } from "../tracking/model";
import { AlertsStore } from "../tracking/alerts";
import { alertCurrency, alertCurrencyText, type TripNow } from "../tracking/alertDetail";
import { alertRow, capturedTime } from "../tracking/presentation";
import { useTick } from "./useTick";

const MINUTE_CHOICES = [2, 3, 5, 7, 10, 15].filter((m) => m >= APPROACHING_MINUTES_MIN && m <= APPROACHING_MINUTES_MAX);

/**
 * Approaching-alert preference and the in-app alerts inbox (docs/08 §9.1).
 * The web app gets no push; this list is where web families see alerts.
 */
export function AlertsPanel({ store, assignmentId, trip, settings = false }: {
  store: AlertsStore; assignmentId: string; trip: TripNow; settings?: boolean;
}) {
  const now = useTick();
  const state = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.state,
  );
  useEffect(() => {
    store.start(assignmentId);
    const resume = () => {
      if (document.visibilityState === "visible" && store.state.kind === "failed") store.start(assignmentId);
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      store.pause();
    };
  }, [store, assignmentId]);

  if (state.kind === "unavailable" && !settings) return null;
  return (
    <section className={settings ? "card stack alert-settings" : "card stack"} aria-labelledby="alerts-heading">
      <div className="row spread">
        <h2 id="alerts-heading">{settings ? "Alert settings" : "Alerts"}</h2>
        <a className="btn" href={settings ? "#/" : "#/alert-settings"}>{settings ? "Back to Track" : "Alert settings"}</a>
      </div>
      {state.kind === "unavailable" && <p className="muted">Alert settings are not available for this trip. Your school may need to restore access.</p>}
      {state.kind === "loading" && <p className="muted" aria-busy>Loading alerts…</p>}
      {state.kind === "failed" && <div className="stack"><p className="muted">Alerts couldn't be loaded.</p>
        <button type="button" className="btn" onClick={() => store.start(assignmentId)}>Try again</button></div>}
      {state.kind === "ready" && (
        <>
          {state.preferenceUnavailable && <p className="muted">Alert preferences are not available for this trip. Your school may need to restore access.</p>}
          {!state.preference && !state.preferenceUnavailable && <p className="muted">Loading alert preferences…</p>}
          {!settings && state.preference && <div className="stack-sm">
            <p className="muted small">Approaching alerts: {state.preference.approachingEnabled
              ? `on, about ${state.preference.approachingMinutes} minutes ahead` : "off"}. Last confirmed choice.</p>
            {state.pending && <p className="small" role="status">{state.saving ? "Saving your choice…" : "Save not confirmed. Open alert settings to retry the same change."}</p>}
          </div>}
          {settings && state.preference && (
            <div className="stack" style={{ gap: "var(--space-sm)" }}>
              <label className="check-row">
                <input type="checkbox" checked={state.preference.tripUpdatesEnabled ?? false}
                  disabled={state.pending !== null}
                  onChange={e => store.save(state.preference!.approachingEnabled, state.preference!.approachingMinutes, e.target.checked)} />
                <span>Phone alerts for cancellations and replacement starts</span>
              </label>
              <p className="muted small">Trip updates stay here even when phone notifications are off. This choice controls allowed registered iPhones; the web does not send phone notifications.</p>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={state.preference.approachingEnabled}
                  disabled={state.pending !== null}
                  onChange={(e) => store.save(e.target.checked, state.preference!.approachingMinutes)}
                />
                <span>Alert me when the bus is about to reach my stop</span>
              </label>
              <label>
                <span className="muted small">How far ahead</span>
                <select
                  value={state.preference.approachingMinutes}
                  disabled={state.pending !== null || !state.preference.approachingEnabled}
                  onChange={(e) => store.save(true, Number(e.target.value))}
                >
                  {[...new Set([...MINUTE_CHOICES, state.preference.approachingMinutes])]
                    .toSorted((a, b) => a - b)
                    .map((m) => (
                      <option key={m} value={m}>
                        About {m} minutes
                      </option>
                    ))}
                </select>
              </label>
              <p className="muted small">
                Approaching alerts appear here once per trip. On the web they are not sent as phone notifications.
              </p>
              {state.pending && <p className="muted small">Requested: {state.pending.approachingEnabled ? `On, about ${state.pending.approachingMinutes} minutes ahead` : "Off"}.
                Last confirmed: {state.preference.approachingEnabled ? `On, about ${state.preference.approachingMinutes} minutes ahead` : "Off"}.</p>}
              {state.pending?.tripUpdatesEnabled !== undefined && <p className="muted small">Trip updates requested: {state.pending.tripUpdatesEnabled ? "On" : "Off"}.
                Last confirmed: {state.preference.tripUpdatesEnabled ? "On" : "Off"}.</p>}
              {state.saveRejected && <p className="error-text small" role="status">Change refused. Check the available choices and try again.</p>}
              {state.saving && <p role="status">Saving your choice…</p>}
              {state.saveFailed && !state.saving && <div className="stack" role="status">
                <p className="error-text small">{state.pending?.approachingEnabled === state.preference.approachingEnabled
                  && state.pending?.approachingMinutes === state.preference.approachingMinutes
                  && (state.pending?.tripUpdatesEnabled === undefined || state.pending.tripUpdatesEnabled === state.preference.tripUpdatesEnabled)
                  ? "Saved choice updated. The school now reports your requested choice. Retry save to finish before editing again."
                  : "Save not confirmed. Your change may already be saved. Retry the same change before editing again."}</p>
                <button type="button" className="btn" onClick={() => store.retry()}>Retry save</button>
              </div>}
            </div>
          )}
          {!settings && (state.alerts.length === 0 ? (
            <p className="muted">No alerts yet.</p>
          ) : (
            <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {state.alerts.map((a) => {
                const row = alertRow(a);
                // I21 alert details: whether this alert still describes the trip.
                const currency = alertCurrencyText(alertCurrency(a, trip, now), (ms) => capturedTime(ms), isTripUpdate(a));
                return (
                  <li key={a.alertId}>
                    <details className="stack" style={{ gap: "var(--space-xs)" }}>
                      <summary>
                        <strong>{row.title}</strong>
                        <span className="muted small"> {isTripUpdate(a) ? "Recorded" : "Sent"} <time dateTime={new Date(a.createdAtMs).toISOString()}>{row.sent}</time>.</span>
                        <span className="muted small"> {row.detail}</span>
                      </summary>
                      <p>
                        <strong>{currency.title}</strong>
                        <br />
                        <span className="muted small">{currency.detail}</span>
                      </p>
                      {a.assignmentId === assignmentId && (
                        <button type="button" className="btn" onClick={() => {
                          const current = document.getElementById("current-trip");
                          current?.scrollIntoView();
                          current?.focus();
                        }}>View current trip</button>
                      )}
                      {isTripUpdate(a) ? <p className="muted small">This records an earlier school cancellation or accepted replacement start.
                        {a.serviceTimezone && ` Service time zone: ${a.serviceTimezone}.`} It does not confirm the current bus location, arrival time or family receipt.</p> : (
                        <p className="muted small">
                          Stop: {a.stopLabel}. Estimated arrival {capturedTime(a.predictedArrivalAtMs)}, estimate made at{" "}
                          {capturedTime(a.predictionGeneratedAtMs)}, alert sent {new Date(a.createdAtMs).toLocaleString()}. Sent by
                          ITSSB from the bus's reported location; arrival times are estimates and can change.
                        </p>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
          ))}
        </>
      )}
    </section>
  );
}
