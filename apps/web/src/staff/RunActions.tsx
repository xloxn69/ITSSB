import type { DeviceSummary } from "@itssb/contracts";
import { useState } from "react";
import { contactStatus } from "./format";
import type { StaffSource } from "./source";
import { Outcome, useMutation } from "./ui";

/** Records a replacement plan; a real authorized start establishes the replacement trip. */
export function RunActions({ source, runId, spares, serverNowMs, receivedAtWallMs, wallNowMs }: {
  source: StaffSource; runId: string; spares: DeviceSummary[];
  serverNowMs: number; receivedAtWallMs: number; wallNowMs: number;
}) {
  const [reason, setReason] = useState("");
  const [spare, setSpare] = useState("");
  const [submittedSpare, setSubmittedSpare] = useState<string | null>(null);
  const { busy, outcome, run } = useMutation(source);
  const selected = spares.find(device => device.deviceId === spare);
  const label = selected?.busLabel ?? selected?.label;
  const contact = selected && contactStatus(selected.lastContactAtMs, serverNowMs, receivedAtWallMs, wallNowMs, selected.revoked);
  const cancel = () => {
    if (window.confirm("Cancel this run? The bus's positions stop being accepted, and families' apps show no trip running.")) {
      setSubmittedSpare(null);
      void run("runOps:cancelRun", { runId, reason }, "Run cancelled.");
    }
  };
  const replace = () => {
    if (!selected) return;
    if (window.confirm(`Cancel this trip and record ${label} as the planned replacement? This does not contact its driver, verify readiness or start the bus. Contact the driver separately.`)) {
      setSubmittedSpare(selected.deviceId);
      void run("runOps:replaceDevice", { runId, replacementDeviceId: selected.deviceId, reason },
        `Trip cancelled; ${label} recorded as the planned replacement. Contact the driver to confirm access and readiness. Tracking changes only after the driver starts the replacement trip.`);
    }
  };
  return (
    <details className="run-actions">
      <summary>Cancel or arrange a replacement</summary>
      <div className="stack" style={{ gap: "var(--space-sm)", paddingTop: "var(--space-sm)" }}>
        <p className="muted small">Arranging a replacement cancels this trip and records a plan. It does not contact a driver or confirm that the replacement is ready to leave.</p>
        <label>
          Reason (staff and drivers see it)
          <input disabled={busy} value={reason} maxLength={200} onChange={event => setReason(event.target.value)} placeholder="Bus broke down at Elm St" />
        </label>
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel run</button>
          <label style={{ flex: "1 1 10rem" }}>
            Replacement bus
            <select value={spare} onChange={event => setSpare(event.target.value)} disabled={busy}>
              <option value="">Choose a bus with no active trip</option>
              {spares.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}{device.busLabel ? ` (${device.busLabel})` : ""}</option>)}
            </select>
          </label>
          <button type="button" className="btn" disabled={busy || !selected} onClick={replace} style={{ alignSelf: "flex-end" }}>Arrange replacement</button>
        </div>
        {spare && !selected && <p role="status" className="error-text">The selected bus is no longer available. Choose another bus.</p>}
        {selected && contact && <section className="card stack" aria-label="Replacement plan stages">
          <h3>Replacement plan: {label}</h3>
          <dl className="facts small" style={{ gridTemplateColumns: "1fr" }}>
            <dt>Bus selection</dt><dd>{outcome?.kind === "done" && submittedSpare === selected.deviceId ? "Recorded as the planned replacement." : "Selected for this plan; not confirmed until saved."}</dd>
            <dt>Last device contact</dt><dd>{contact.text}. Contact alone does not confirm readiness.</dd>
            <dt>Driver acknowledgment</dt><dd>Not recorded here. Contact the replacement driver.</dd>
            <dt>Route and driver access</dt><dd>Not verified here. The driver must confirm access to the same approved route.</dd>
            <dt>GPS and departure readiness</dt><dd>Not verified here. Ask the driver to check before leaving.</dd>
            <dt>Replacement trip</dt><dd>Not started by this action. Families see its location only after an authorized start.</dd>
          </dl>
        </section>}
        <Outcome outcome={outcome} />
      </div>
    </details>
  );
}
