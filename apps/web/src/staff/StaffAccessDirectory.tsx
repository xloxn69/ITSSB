import { MAX_STAFF_REASON_LENGTH, type StaffAccessMember } from "@itssb/contracts";
import { useRef, useState } from "react";
import { dateTime } from "./format";
import { mutationOutcome, type MutationOutcome, type StaffSource } from "./source";
import { StaffAccessCommand } from "./staffAccessCommand";
import { Empty, Outcome } from "./ui";

export function StaffAccessDirectory({ source, members }: { source: StaffSource; members: StaffAccessMember[] }) {
  return <section className="card stack" aria-labelledby="staff-access-title">
    <h1 id="staff-access-title">Staff access</h1>
    <p className="muted small">Every active staff member can manage all buses, family requests and staff access. Deactivating removes staff privileges, including in an existing signed-in session. Separate family access stays unchanged.</p>
    {members.length === 0 ? <Empty text="No staff accounts returned." /> :
      <div className="stack">{members.map((member) => <StaffAccessCard key={member.userId} source={source} member={member} />)}</div>
    }
  </section>;
}

export function StaffAccessCard({ source, member }: { source: StaffSource; member: StaffAccessMember }) {
  const [intendedAccess, setIntendedAccess] = useState<"active" | "inactive" | null>(null);
  const [reason, setReason] = useState("");
  const [confirmationName, setConfirmationName] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<MutationOutcome | null>(null);
  const command = useRef(new StaffAccessCommand());
  const sending = useRef(false);
  const desiredAccess = command.current.pending?.access ?? intendedAccess ?? (member.access === "active" ? "inactive" : "active");
  const verb = desiredAccess === "inactive" ? "Deactivate" : "Reactivate";
  const locked = command.current.pending !== null;
  async function send() {
    if (sending.current || intendedAccess === null) return;
    sending.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const raw = await command.current.send(source, { userId: member.userId, access: intendedAccess, reason, confirmationName });
      const result = mutationOutcome(raw, "Access change accepted. The directory shows current access.");
      setOutcome(result);
      if (result.kind === "done") {
        setIntendedAccess(null);
        setReason("");
        setConfirmationName("");
      }
    } catch {
      setOutcome({ kind: "failed", message: "No answer yet. The change may have happened. Retry the same confirmed request to check." });
    } finally { sending.current = false; setBusy(false); }
  }
  return <article className="card stack">
    <div className="row"><h2>{member.displayName}{member.isCurrentUser ? " (you)" : ""}</h2><span className="badge">{member.access === "active" ? "Active" : "Inactive"}</span></div>
    <p className="muted small">{member.access === "active" ? "All staff operations" : "No staff privileges"}</p>
    {member.lastChange ? <p className="small">{member.lastChange.access === "active" ? "Reactivated" : "Deactivated"} by {member.lastChange.actorName ?? "staff (name not recorded)"} · {dateTime(member.lastChange.atMs)} · Staff website<br />Reason: {member.lastChange.reason ?? "Not recorded"}</p> : <p className="muted small">No access change recorded.</p>}
    {intendedAccess === null ? <button type="button" className="btn" onClick={() => { setIntendedAccess(member.access === "active" ? "inactive" : "active"); setOutcome(null); }}>{verb} access</button> :
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <h3>{locked ? "Confirming access change" : `${verb} ${member.displayName}?`}</h3>
        <p className="small">{desiredAccess === "inactive" ? "Staff queries and actions will be refused. Their identity, past records and separate family relationships are kept." : "This explicitly restores all staff privileges. An invitation cannot reactivate this account."} The reason, your name and the time are recorded.</p>
        <label>Reason (no student details)<textarea required maxLength={MAX_STAFF_REASON_LENGTH} value={reason} disabled={locked || busy} onChange={(e) => setReason(e.target.value)} /></label>
        <label>Type {member.displayName} to confirm<input required value={confirmationName} disabled={locked || busy} onChange={(e) => setConfirmationName(e.target.value)} /></label>
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy || !reason.trim() || confirmationName !== member.displayName}>{busy ? "Sending…" : locked ? "Retry same request" : `Confirm ${verb.toLowerCase()}`}</button>
          {!locked && <button type="button" className="btn" disabled={busy} onClick={() => setIntendedAccess(null)}>Cancel</button>}
        </div>
      </form>
    }
    <Outcome outcome={outcome} />
  </article>;
}
