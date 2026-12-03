import { MAX_STUDENT_NAME_LENGTH, type EnrollmentApplicantAccount, type EnrollmentRelationship, type EnrollmentRequestForReview, type GetStudentResult,
  type InvitationScope, type SearchStudentsResult, type StudentIdentity, type StudentSummary, studentRecordReference } from "@itssb/contracts";
import { useEffect, useId, useState } from "react";
import { TapDropped, heldBack, useHeldWhilePressed } from "./EnrollmentPages";
import { lookAlikeAdvice, lookAlikeNotes, recordLabel, studentRecordLabel } from "./invitationIdentity";
import type { StaffSource } from "./source";
import { Loaded, type Ready, useStaffQuery } from "./ui";

/** A declared relationship is intent. Staff verify identity before granting it. */
export function EnrollmentIdentityReview({ source, request, relationship, recordChoice, selectedStudent, verified, disabled,
  onRelationship, onRecordChoice, onStudent, onVerified }: {
  source: StaffSource; request: EnrollmentRequestForReview; relationship: EnrollmentRelationship | "";
  recordChoice: "new" | "existing" | ""; selectedStudent: StudentSummary | null; verified: boolean; disabled: boolean;
  onRelationship: (value: EnrollmentRelationship) => void; onRecordChoice: (value: "new" | "existing") => void;
  onStudent: (value: StudentSummary | null) => void; onVerified: (value: boolean) => void;
}) {
  // Per review panel: every request's panel stays mounted, so a fixed id could point at another request's record.
  const chosenRecord = useId();
  const recordChosen = recordChoice === "existing" && selectedStudent !== null;
  return <fieldset disabled={disabled} className="stack flush" style={{ minWidth: 0 }}>
    <legend>Verify account and child</legend>
    <SignInIdentity account={request.applicantAccount} statedName={request.applicantName} />
    {request.relationship ? <p>Requested: {request.relationship === "guardian" ? "Guardian access to this child" : "Student's own account"}</p> :
      <label>Verified relationship
        <select aria-label="Verified relationship" value={relationship} onChange={(e) => onRelationship(e.target.value as EnrollmentRelationship)}>
          <option value="" disabled>Verify with the applicant…</option>
          <option value="guardian">Guardian access to this child</option>
          <option value="student">Student's own account</option>
        </select>
      </label>}
    {!request.relationship && <p className="muted small">This older request did not declare a relationship. Verify it before deciding; the child's name does not identify the account holder.</p>}
    <label>School child record
      <select aria-label="School child record" value={recordChoice} onChange={(e) => onRecordChoice(e.target.value as "new" | "existing")}>
        <option value="" disabled>Choose after checking school records…</option>
        <option value="existing">Use an existing school child record</option>
        <option value="new">Create a separate child record</option>
      </select>
    </label>
    {recordChoice === "existing" && <ExistingChild source={source} anchor={`child-search:${request.enrollmentRequestId}`} selected={selectedStudent} onSelect={onStudent} recordId={chosenRecord} />}
    {recordChoice === "new" && <p className="muted small">A separate record will be created for {request.studentName}. Check for an existing child first to avoid splitting their routes and guardian links.</p>}
    <label className="choice">
      {/* What staff verify names the exact record chosen: its full record ID, which no other record shares. */}
      <input type="checkbox" checked={verified} onChange={(e) => onVerified(e.target.checked)} aria-describedby={recordChosen ? chosenRecord : undefined} />
      <span>I verified this sign-in, the child's school record, and this relationship against school records.</span>
    </label>
    <p className="muted small">Guardian approval keeps the account separate from the child's own sign-in. Existing assignments and guardian links are preserved.</p>
  </fieldset>;
}

/**
 * The signed-in account that receives access, beside what the person typed.
 * Route enrollment and guardian links share these words so staff review both
 * the same way. Never a raw identity token.
 */
export function SignInIdentity({ account, statedName }: { account: EnrollmentApplicantAccount | undefined; statedName: string | undefined }) {
  return <>
    <p>Sign-in name: {account?.displayName ?? "Unavailable"}</p>
    <p>Verified email: {account?.verifiedEmail ?? "Unavailable — verify the sign-in through school records"}</p>
    {statedName && <p>Guardian's stated name: {statedName}</p>}
  </>;
}

/** How a confirmation names the account that receives access. */
export function accountLabel(account: EnrollmentApplicantAccount | undefined): string {
  if (account?.verifiedEmail) return account.displayName ? `${account.displayName} (${account.verifiedEmail})` : account.verifiedEmail;
  return account?.displayName ? `${account.displayName} (no verified email)` : "this sign-in (no verified details)";
}

/**
 * What a match shows about a school record, so same-name records can be told
 * apart: sign-in, routes and stops, guardians. A route the child has left is
 * marked Removed, as on the Students page, so it never reads as current.
 */
function matchDetails(student: StudentSummary): string {
  const guardians = student.guardians.filter((g) => g.status === "approved").map((g) => g.guardianName);
  return [
    student.hasOwnAccount ? "Student sign-in" : "No student sign-in",
    student.assignments.map(a => `${a.routeLabel}, ${a.stopLabel}${a.status === "revoked" ? " (Removed)" : ""}`).join("; ") || "No assignments",
    guardians.length > 0 ? `guardians: ${guardians.join(", ")}` : "no linked guardians",
  ].join(" · ");
}

/** A count of current rows, with the removed ones named apart. */
function currentCount(rows: { status: "approved" | "revoked" }[], one: string, many: string): string {
  const current = rows.filter((row) => row.status === "approved").length;
  const removed = rows.length - current;
  return `${current} current ${current === 1 ? one : many}${removed > 0 ? ` (${removed} removed)` : ""}`;
}

/**
 * The record's identity among the matches loaded here: its short reference,
 * and how many other loaded records share its name and look alike (the same
 * details on screen). A lower bound when more matches exist than are shown.
 */
function matchIdentity(student: StudentSummary, loaded: StudentSummary[], hasMore: boolean): StudentIdentity {
  const name = student.displayName.trim().toLocaleLowerCase();
  const others = loaded.filter((other) => other.studentId !== student.studentId && other.displayName.trim().toLocaleLowerCase() === name);
  const details = matchDetails(student);
  return {
    studentId: student.studentId,
    reference: studentRecordReference(student.studentId),
    routes: student.assignments.filter((a) => a.status === "approved").map((a) => ({ routeLabel: a.routeLabel, stopLabel: a.stopLabel })),
    guardians: student.guardians.filter((g) => g.status === "approved").map((g) => g.guardianName),
    hasOwnAccount: student.hasOwnAccount,
    more: false,
    namesakes: others.length,
    namesakesComplete: !hasMore,
    lookalikes: others.filter((other) => matchDetails(other) === details).length,
  };
}

function ExistingChild({ source, anchor, selected, onSelect, recordId }: {
  source: StaffSource; anchor: string; selected: StudentSummary | null; onSelect: (value: StudentSummary | null) => void; recordId: string;
}) {
  const [text, setText] = useState("");
  const [gone, setGone] = useState(false);
  const { state } = useStaffQuery<Ready<SearchStudentsResult>>(source, "students:search", { text: text.trim() });
  // A match cannot move while staff press it; a tap that still lands elsewhere is reported above the matches.
  const shown = useHeldWhilePressed(state, text.trim());
  // While a press holds these matches as shown, their texts say so and name what is waiting.
  const waiting = shown !== state && shown.kind === "ready" && state.kind === "ready"
    ? heldBack(shown.value.students, state.value.students, student => student.studentId, ["match", "matches"]) : null;
  return <div className="stack">
    <label>Search school children by name
      <input value={text} maxLength={MAX_STUDENT_NAME_LENGTH} onChange={(e) => { setText(e.target.value); setGone(false); onSelect(null); }} autoComplete="off" />
    </label>
    {gone && !selected && <p role="alert" className="error-text small flush">The record you chose no longer exists. Choose again.</p>}
    {selected ? <ChosenRecord key={selected.studentId} source={source} selected={selected} recordId={recordId}
      onChange={onSelect} onGone={() => { setGone(true); onSelect(null); }} /> : text.trim().length >= 2 ? <Loaded state={shown}>{({ students, hasMore }) => {
      // Same-name records are told apart by their reference; look-alike notes are advice, never a block.
      const identities = students.map((student) => matchIdentity(student, students, hasMore));
      const scopes: InvitationScope[] = students.map((student, i) => ({ scopeId: student.studentId, label: student.displayName, direction: null, student: identities[i]! }));
      return <div className="stack" data-tap-anchor={anchor}>
        <TapDropped at={anchor} />
        {students.length === 0 && <p>{waiting ? `No matching children when this list was shown. ${waiting}.` : "No matching children. Check spelling before creating a separate record."}</p>}
        {students.map((student, i) => {
          const advice = lookAlikeAdvice(identities[i]!);
          return <button key={student.studentId} type="button" className="btn" data-press={student.studentId} onClick={() => { setGone(false); onSelect(student); }}>
            {student.displayName} · {matchDetails(student)} · {recordLabel(identities[i]!.reference)}{advice && ` · ${advice}`}
          </button>;
        })}
        {lookAlikeNotes(scopes, "guardian_link", hasMore, "not all shown here").map((note) => <p key={note.name} className="small flush" role="note">{note.text}</p>)}
        {hasMore && <p className="muted small">Showing 20 matches{waiting && " when this list was shown"}. Refine the name to find another record.</p>}
      </div>;
    }}</Loaded> : <p className="muted small">Enter at least two characters. Matching a name never verifies identity.</p>}
  </div>;
}

/** What staff verify about a record: its name, sign-in, and every route and guardian with its state. */
function recordKey(student: StudentSummary): string {
  return JSON.stringify([
    student.displayName,
    student.hasOwnAccount,
    student.assignments.map((a) => [a.assignmentId, a.routeLabel, a.stopLabel, a.status]).toSorted(),
    student.guardians.map((g) => [g.guardianLinkId, g.guardianName, g.status]).toSorted(),
  ]);
}

/**
 * The chosen school record, kept current by its ID from live data. When what
 * staff verify changes (a route removed, a guardian added), the chosen record
 * is replaced with the new one, which clears verification, so staff never
 * approve against details that are no longer true.
 */
function ChosenRecord({ source, selected, recordId, onChange, onGone }: {
  source: StaffSource; selected: StudentSummary; recordId: string;
  onChange: (value: StudentSummary | null) => void; onGone: () => void;
}) {
  const { state } = useStaffQuery<Ready<GetStudentResult>>(source, "students:get", { studentId: selected.studentId });
  const latest = state.kind === "ready" && state.value.student.studentId === selected.studentId ? state.value.student : null;
  const changed = latest !== null && recordKey(latest) !== recordKey(selected);
  useEffect(() => { if (changed && latest) onChange(latest); }, [changed, latest, onChange]);
  const missing = state.kind === "not_found";
  useEffect(() => { if (missing) onGone(); }, [missing, onGone]);
  return <div className="stack">
    <strong>Selected school child: {selected.displayName}</strong>
    <p id={recordId} className="small flush">{studentRecordLabel(selected.studentId)}</p>
    <p className="small">{selected.hasOwnAccount ? "Has a student sign-in" : "No student sign-in"} · {currentCount(selected.assignments, "route assignment", "route assignments")} · {currentCount(selected.guardians, "guardian relationship", "guardian relationships")}</p>
    {state.kind === "failed" && <p role="alert" className="error-text small flush">Couldn&apos;t check this record for changes. Check it on the Students page before approving.</p>}
    {state.kind === "access_unavailable" && <p role="alert" className="error-text small flush">This account can&apos;t check school records. Ask an administrator for access.</p>}
    <a className="btn" href={`#/staff/students/${encodeURIComponent(selected.studentId)}`}>Review this child's school record</a>
    <button type="button" className="btn" onClick={() => onChange(null)}>Choose a different child</button>
  </div>;
}
