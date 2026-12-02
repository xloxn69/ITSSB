import { MAX_DRIVER_NOTE_LENGTH, type AttendanceStatus, type CheckInRecord } from "@itssb/contracts";
import { useEffect, useRef, useState } from "react";
import { AttendanceCorrectionSubmission } from "./correctionSubmission";
import { recordText } from "./EnrollmentPages";
import type { StaffSource } from "./source";

export function AttendanceCorrection({ source, runId, assignmentId, studentName, current, active, onOpenChange }: {
  source: StaffSource; runId: string; assignmentId: string; studentName: string; current: CheckInRecord; active: boolean;
  /** Told whenever the form opens or closes, so a roster can keep an open correction in view. */
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const report = useRef(onOpenChange);
  report.current = onOpenChange;
  useEffect(() => { report.current?.(open); }, [open]);
  useEffect(() => () => report.current?.(false), []);
  const [status, setStatus] = useState<AttendanceStatus>(current.status === "boarded" ? "not_boarded" : "boarded");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<CheckInRecord | null>(null);
  const [submission, setSubmission] = useState<AttendanceCorrectionSubmission | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [message, setMessage] = useState("");

  async function send() {
    if (sending.current || (!submission && (!active || !preview))) return;
    const pending = submission ?? new AttendanceCorrectionSubmission({
      requestId: crypto.randomUUID(), runId, assignmentId, correctsCheckInId: preview!.checkInId, status, reason,
    });
    setSubmission(pending);
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await pending.send(source);
      if (result.status === "accepted") {
        setSubmission(null);
        setPreview(null);
        setReason("");
        setOpen(false);
        setMessage("Correction recorded. The original remains in history.");
      } else if (result.status === "refused") {
        setSubmission(null);
        setPreview(null);
        setMessage(result.message);
      } else {
        // Access may have changed after an accepted command: keep the command
        // intact until access returns and its receipt can be reconciled.
        setMessage("Staff access is unavailable. Your submitted correction is kept here; sign in with the same staff account and retry.");
      }
    } catch {
      setMessage("No confirmed answer. Your submitted details are locked. Retry this correction to safely check its result.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <div className="stack attendance-correction" style={{ gap: "var(--space-xs)" }}>
    {!open && active && <button type="button" className="btn" onClick={() => { setOpen(true); setMessage(""); if (!reason) setStatus(current.status === "boarded" ? "not_boarded" : "boarded"); }}>Correct attendance</button>}
    {open && <form className="stack" onSubmit={(event) => { event.preventDefault(); if (submission || preview || !active || !reason.trim()) return; setPreview({ ...current }); setMessage(""); }}>
      <h3>Correct attendance for {studentName}</h3>
      <p className="small muted">Active trips only. This adds a staff correction; the original entry stays in history.</p>
      <fieldset className="stack" aria-label="Correction details" disabled={busy || submission !== null || preview !== null || !active}>
        <label>Corrected status<select value={status} onChange={(event) => setStatus(event.target.value as AttendanceStatus)}>
          <option value="boarded">Boarding recorded</option><option value="not_boarded">Recorded as not boarded</option>
        </select></label>
        <label>Reason for correction<textarea required maxLength={MAX_DRIVER_NOTE_LENGTH} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      </fieldset>
      {(preview || submission) && <div className="stack small correction-preview" style={{ gap: "var(--space-xs)" }}>
        <p><strong>Replacing:</strong> {recordText(preview ?? current)}</p>
        <p><strong>Families will see:</strong> {status === "boarded" ? "Boarding recorded" : "Recorded as not boarded"} · Staff correction · the time this correction is accepted.</p>
        <p><strong>Reason:</strong> {reason}</p>
        <p>The current entry and its source, author and time remain in history. This records an office report, not proof of physical boarding.</p>
      </div>}
      {!active && <p className="small muted">This trip is no longer active. New office corrections are unavailable.</p>}
      <div className="row">
        {submission ? <button type="button" className="btn primary" disabled={busy} onClick={() => void send()}>{busy ? "Sending correction…" : "Retry this correction"}</button>
          : preview ? <>
            <button type="button" className="btn primary" disabled={busy || !active} onClick={() => void send()}>Confirm correction</button>
            <button type="button" className="btn" onClick={() => setPreview(null)}>Edit details</button>
          </> : <button type="submit" className="btn" disabled={!active || !reason.trim()}>Preview correction</button>}
        {!submission && <button type="button" className="btn" onClick={() => { setOpen(false); setPreview(null); }}>Cancel</button>}
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
  </div>;
}
