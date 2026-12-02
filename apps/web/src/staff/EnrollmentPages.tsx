import { TripContextFilters } from "./TripContextFilters";
import { useTripHistory } from "./useTripHistory";
import { useRequestHistory } from "./useRequestHistory";
import { RequestHistoryControls } from "./RequestHistoryControls";
import { useStudentDirectory } from "./useStudentDirectory";
import {
  type CheckInRecord,
  type CheckInSource,
  type EnrollmentRequestForReview,
  type EnrollmentRelationship,
  type GuardianLinkRequestForReview,
  type GetStudentResult,
  type EnrollmentRequestsPageResult,
  type GuardianLinkRequestsPageResult,
  type ListInvitationsResult,
  type ListRoutesResult,
  MAX_STUDENT_NAME_LENGTH,
  type RecentRun,
  type RequestStatus,
  type RunAttendanceResult,
  type RunAttendanceStudent,
  type StaffTripRecordContext,
  type StudentSummary,
} from "@itssb/contracts";
import { useState } from "react";
import { CreatedInvitationHandoff } from "./InvitationHandoff";
import { StudentRecordEntry } from "./StudentRecordForm";
import type { StudentRecordCommands } from "./studentRecordCommand";
import { EnrollmentIdentityReview, SignInIdentity, accountLabel } from "./EnrollmentIdentityReview";
import { AttendanceCorrection } from "./AttendanceCorrection";
import { DIRECTION_LABEL, dateTime, runHistoryLines, runStateLabel, staffReportText } from "./format";
import type { StaffSource } from "./source";
import { Empty, Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";
import { useInvitationClock, unconfirmedExpiry, type InvitationClock } from "./useInvitationClock";

/**
 * Staff pages for enrollment, guardian links, invitations, students,
 * attendance and audit (docs/09, docs/12). The server checks the staff role
 * on every call; these pages show its answers, including refusals.
 */

const DAY = 24 * 60 * 60 * 1000;

const REQUEST_LABEL: Record<RequestStatus, string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

/** The words for where an attendance record came from. Never "verified boarding". */
export const SOURCE_LABEL: Record<CheckInSource, string> = {
  student_qr_claim: "Student QR claim",
  staff_recorded: "Staff recorded",
  staff_correction: "Staff correction",
};

export function recordText(record: CheckInRecord | null): string {
  if (!record) return "Nothing recorded";
  const what = record.status === "boarded"
    ? record.source === "student_qr_claim" ? "Checked in" : "Boarding recorded"
    : "Recorded as not boarded";
  return `${what} · ${SOURCE_LABEL[record.source]} · ${dateTime(record.recordedAtMs)}`;
}

/** One stable request identity per attempt, so a retry after a timeout reuses it. */
function useRequestId(): [string, () => void] {
  const [id, setId] = useState(() => crypto.randomUUID());
  return [id, () => setId(crypto.randomUUID())];
}

// MARK: Enrollment requests

export function EnrollmentPage({ source }: { source: StaffSource }) {
  const history = useRequestHistory<Ready<EnrollmentRequestsPageResult>>(source, "enrollment:pageRequests");
  const { state } = history;
  return (
    <section className="card stack">
      <h1>Enrollment requests</h1>
      <p className="muted small">
        Families ask to join a route with the student's name and address. Nobody can track a bus until you approve.
        Addresses are private: they appear only here.
      </p>
      <RequestHistoryControls history={history} source={source} enrollment />
      <Loaded state={state}>
        {({ requests, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {requests.length} requests on this page · {nextCursor ? "Older requests available." : "End of matching history."} This is not a total count.</p>
          {
          requests.length === 0 ? (
            <Empty text="No matching requests." />
          ) : (
            <div className="stack">
              {requests.map((r) => (
                <EnrollmentRequestCard key={r.enrollmentRequestId} source={source} request={r} />
              ))}
            </div>
          )}
        </>}
      </Loaded>
    </section>
  );
}

function EnrollmentRequestCard({ source, request: r }: { source: StaffSource; request: EnrollmentRequestForReview }) {
  const { busy, outcome, run } = useMutation(source);
  const [stopId, setStopId] = useState(r.requestedStopId ?? "");
  const [reason, setReason] = useState("");
  const [relationship, setRelationship] = useState<EnrollmentRelationship | "">(r.relationship ?? "");
  const [recordChoice, setRecordChoice] = useState<"new" | "existing" | "">("");
  const [selectedStudent, setSelectedStudent] = useState<StudentSummary | null>(null);
  const [verified, setVerified] = useState(false);
  const canApprove = r.eligibleStops.some(s => s.stopId === stopId) && relationship && verified && (recordChoice === "new" || (recordChoice === "existing" && selectedStudent));
  const approve = () => {
    const stop = r.eligibleStops.find((s) => s.stopId === stopId);
    if (!stop || !canApprove || !relationship) return;
    const child = recordChoice === "existing" ? selectedStudent!.displayName : r.studentName;
    if (window.confirm(`Approve ${relationship === "guardian" ? "guardian access" : "the student's own account"} for ${child} on ${r.routeLabel} at ${stop.label}? ${recordChoice === "new" ? "This creates a separate school child record." : "This uses the school record you selected."}`)) {
      void run("enrollment:approve", { enrollmentRequestId: r.enrollmentRequestId, stopId, relationship,
        ...(recordChoice === "existing" ? { existingStudentId: selectedStudent!.studentId } : {}) }, "Approved. The verified relationship can now track this route.");
    }
  };
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>{r.studentName}</h2>
        <span className="badge">{REQUEST_LABEL[r.status]}</span>
      </div>
      <p className="muted small">
        {r.routeLabel} · {DIRECTION_LABEL[r.direction]} · submitted {dateTime(r.submittedAtMs)}
      </p>
      <dl className="stack flush" style={{ gap: "var(--space-xs)" }}>
        <div>
          <dt className="muted small">Address (private)</dt>
          <dd className="flush">{r.address}</dd>
        </div>
        <div>
          <dt className="muted small">Requested stop</dt>
          <dd className="flush">{r.requestedStopLabel ?? "None fit — needs your choice"}</dd>
        </div>
        {r.note && (
          <div>
            <dt className="muted small">Note from the family</dt>
            <dd className="flush">{r.note}</dd>
          </div>
        )}
      </dl>
      {r.status === "pending" ? (
        <>
          <EnrollmentIdentityReview source={source} request={r} relationship={relationship} recordChoice={recordChoice}
            selectedStudent={selectedStudent} verified={verified} disabled={busy}
            onRelationship={(value) => { setRelationship(value); setVerified(false); }}
            onRecordChoice={(value) => { setRecordChoice(value); setSelectedStudent(null); setVerified(false); }}
            onStudent={(value) => { setSelectedStudent(value); setVerified(false); }} onVerified={setVerified} />
          <label>
            Approve at stop
            <select aria-label="Approve at stop" value={stopId} onChange={(e) => { setStopId(e.target.value); setVerified(false); }}>
              <option value="">Choose an approved stop…</option>
              {r.eligibleStops.map((s) => (
                <option key={s.stopId} value={s.stopId}>
                  {s.sequence + 1}. {s.label}
                </option>
              ))}
            </select>
          </label>
          {r.eligibleStops.length === 0 && <p className="muted small">This route has no approved stops, so it can't be approved yet.</p>}
          <button type="button" className="btn btn-primary" disabled={busy || !stopId || !canApprove} onClick={approve}>
            Approve
          </button>
          <label>
            Reason for rejecting (shown to the family)
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            onClick={() => void run("enrollment:reject", { enrollmentRequestId: r.enrollmentRequestId, reason }, "Rejected. The family sees your reason.")}
          >
            Reject with this reason
          </button>
        </>
      ) : (
        <p className="muted small">
          {REQUEST_LABEL[r.status]}
          {` · ${r.approvedRelationship === "guardian" ? "Guardian access" : r.approvedRelationship === "student" ? "Student's own account" : "Relationship not recorded"}`}
          {r.reviewerName && ` by ${r.reviewerName}`} · {dateTime(r.decidedAtMs)}
          {r.decisionReason && ` · ${r.decisionReason}`}
        </p>
      )}
      <Outcome outcome={outcome} />
    </article>
  );
}

// MARK: Guardian link requests

export function GuardianLinksPage({ source }: { source: StaffSource }) {
  const history = useRequestHistory<Ready<GuardianLinkRequestsPageResult>>(source, "guardianLinks:pageRequests");
  const { state } = history;
  return (
    <section className="card stack">
      <h1>Guardian link requests</h1>
      <p className="muted small">
        A guardian redeems a single-use invitation you issued for one student. Check the sign-in, the child's school
        record and the relationship against school records before approving. Approval gives that sign-in, not the typed
        name, access to this child. Knowing a student's name is never enough.
      </p>
      <RequestHistoryControls history={history} source={source} />
      <Loaded state={state}>
        {({ requests, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {requests.length} requests on this page · {nextCursor ? "Older requests available." : "End of matching history."} This is not a total count.</p>
          {
          requests.length === 0 ? (
            <Empty text="No matching requests." />
          ) : (
            <div className="stack">
              {requests.map((r) => (
                <LinkRequestCard key={r.linkRequestId} source={source} request={r} />
              ))}
            </div>
          )}
        </>}
      </Loaded>
    </section>
  );
}

function LinkRequestCard({ source, request: r }: { source: StaffSource; request: GuardianLinkRequestForReview }) {
  const { busy, outcome, run } = useMutation(source);
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  const account = accountLabel(r.applicantAccount);
  // Without a verified email staff cannot tell this account from another one.
  const evidence = Boolean(r.applicantAccount?.verifiedEmail);
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>
          Guardian access <span className="muted">for {r.studentDisplayName}</span>
        </h2>
        <span className="badge">{REQUEST_LABEL[r.status]}</span>
      </div>
      <p className="muted small">Submitted {dateTime(r.submittedAtMs)}</p>
      {r.status === "pending" ? (
        <>
          <fieldset disabled={busy} className="stack flush" style={{ minWidth: 0 }}>
            <legend>Verify account and child</legend>
            <SignInIdentity account={r.applicantAccount} statedName={r.guardianName} />
            <p>
              School child record: {r.studentDisplayName}{" "}
              <a href={`#/staff/students/${encodeURIComponent(r.studentId)}`}>Review this child's school record</a>
            </p>
            {evidence ? <label className="choice">
              <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
              <span>I verified this sign-in, the child's school record, and this relationship against school records.</span>
            </label> : <p className="error">No verified sign-in email was recorded for this request, so this account can't be told apart from another.
              Reject it with a reason and issue a new guardian code.</p>}
            <p className="muted small">Approval links this sign-in to this child only. The typed name is never checked by the system.</p>
          </fieldset>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !verified || !evidence}
            onClick={() => {
              if (window.confirm(`Give ${account} guardian access to ${r.studentDisplayName}? This sign-in will see this student's bus.`)) {
                void run("guardianLinks:approve", { linkRequestId: r.linkRequestId, identityVerified: true }, "Linked. The verified sign-in can now see this student's bus.");
              }
            }}
          >
            Approve link
          </button>
          <label>
            Reason for rejecting
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            onClick={() => void run("guardianLinks:reject", { linkRequestId: r.linkRequestId, reason }, "Rejected.")}
          >
            Reject with this reason
          </button>
        </>
      ) : (
        <>
          <SignInIdentity account={r.applicantAccount} statedName={r.guardianName} />
          <p className="muted small">
            {REQUEST_LABEL[r.status]}
            {r.reviewerName && ` by ${r.reviewerName}`} · {dateTime(r.decidedAtMs)}
            {r.decisionReason && ` · ${r.decisionReason}`}
          </p>
        </>
      )}
      <Outcome outcome={outcome} />
    </article>
  );
}

// MARK: Invitations

export function InvitationsPage({ source }: { source: StaffSource }) {
  const clock = useInvitationClock(source);
  const routes = useStaffQuery<Ready<ListRoutesResult>>(source, "routes:list");
  const { state } = useStaffQuery<Ready<ListInvitationsResult>>(source, "enrollment:listInvitations");
  const { busy, outcome, last, act } = useMutation(source);
  const [routeId, setRouteId] = useState("");
  const [issuedFor, setIssuedFor] = useState("");
  const [days, setDays] = useState("7");
  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="new-invite">
        <h1 id="new-invite">Route invitation</h1>
        <p className="muted small">
          One code for a route. Families who use it can ask to join; you still approve each request. Drivers can also show
          one on the bus.
        </p>
        <Loaded state={routes.state}>
          {({ routes: list }) => (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const route = list.find(r => r.routeId === routeId);
                setIssuedFor(route ? `${route.label} · ${DIRECTION_LABEL[route.direction]}` : "the selected route");
                void act("enrollment:createRouteInvitation", { routeId, ttlMs: Number(days) * DAY }, "Invitation created.");
              }}
            >
              <label>
                Route
                <select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
                  <option value="">Choose a route…</option>
                  {list
                    .filter((r) => r.currentVersion)
                    .map((r) => (
                      <option key={r.routeId} value={r.routeId}>
                        {r.label} · {DIRECTION_LABEL[r.direction]}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Valid for
                <select value={days} onChange={(e) => setDays(e.target.value)}>
                  <option value="1">1 day</option>
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                </select>
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy || !routeId}>
                Create invitation
              </button>
            </form>
          )}
        </Loaded>
        <CreatedInvitationHandoff raw={last} purpose="route_enrollment" scope={issuedFor} />
        <Outcome outcome={outcome} />
      </section>
      <section className="card stack">
        <h2>Issued invitations</h2>
        {!clock.checking && !clock.confirmed && <button type="button" className="btn" onClick={clock.refresh}>Refresh expiry</button>}
        <Loaded state={state}>
          {({ invitations }) =>
            invitations.length === 0 ? (
              <Empty text="No invitations yet." />
            ) : (
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>For</th>
                    <th>Kind</th>
                    <th>State</th>
                    <th>Issued</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((i) => (
                    <InvitationRow key={i.invitationId} source={source} invitation={i} clock={clock} />
                  ))}
                </tbody>
              </table>
            )
          }
        </Loaded>
      </section>
    </div>
  );
}

function InvitationRow({
  source,
  invitation: i,
  clock,
}: {
  source: StaffSource;
  invitation: Ready<ListInvitationsResult>["invitations"][number];
  clock: InvitationClock;
}) {
  const { busy, outcome, run } = useMutation(source);
  const state = i.revoked
    ? "Revoked"
    : i.usedAtMs !== null
      ? `Used ${dateTime(i.usedAtMs)}`
      : clock.nowMs !== null && i.expiresAtMs <= clock.nowMs
        ? "Expired"
        : !clock.confirmed ? unconfirmedExpiry(clock) : `Valid until ${dateTime(i.expiresAtMs)}`;
  const live = !i.revoked && i.usedAtMs === null && (clock.nowMs === null || i.expiresAtMs > clock.nowMs);
  return (
    <tr>
      <td data-label="For">{i.routeLabel ?? i.studentDisplayName ?? "—"}</td>
      <td data-label="Kind">{i.purpose === "route_enrollment" ? "Route" : "Guardian (single use)"}</td>
      <td data-label="State"><div>
        <span>{state}</span>
        {(!live || !clock.confirmed) && <div className="muted small">Expires {dateTime(i.expiresAtMs)}</div>}
      </div></td>
      <td data-label="Issued">
        {dateTime(i.issuedAtMs)}
        {i.issuedByName && <div className="muted small">by {i.issuedByName}</div>}
      </td>
      <td data-label="">
        {live && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Revoke this invitation? Anyone holding it can no longer use it.")) {
                void run("enrollment:revokeInvitation", { invitationId: i.invitationId }, "Revoked.");
              }
            }}
          >
            Revoke
          </button>
        )}
        <Outcome outcome={outcome} />
      </td>
    </tr>
  );
}

// MARK: Students

export function StudentsPage({ source, commands }: { source: StaffSource; commands: StudentRecordCommands }) {
  const directory = useStudentDirectory(source);
  const { state } = directory;
  const [search, setSearch] = useState("");
  return (
    <section className="card stack">
      <h1>Students</h1>
      <StudentRecordEntry source={source} commands={commands} />
      <form className="row" onSubmit={event => { event.preventDefault(); directory.find(search); }}>
        <label className="stack small">Student name
          <input value={search} onChange={event => setSearch(event.target.value)} minLength={2} maxLength={MAX_STUDENT_NAME_LENGTH} />
        </label>
        <button className="btn" type="submit">Search students</button>
        <button className="btn" type="button" onClick={() => { setSearch(""); directory.find(""); }}>All students</button>
      </form>
      <p className="muted small">Search the whole directory by name. Unfiltered pages show the newest records first; search results use name relevance.</p>
      <nav className="row" aria-label="Student directory pages">
        <button className="btn" disabled={directory.page === 1} onClick={directory.previous}>Previous page</button>
        <button className="btn" disabled={state.kind !== "ready" || state.value.nextCursor === null} onClick={directory.next}>Next page</button>
        {directory.page > 1 && <button className="btn" onClick={directory.first}>First page</button>}
      </nav>
      {state.kind === "ready" && <p className="muted small" role="status">Page {directory.page} · {state.value.students.length} {state.value.students.length === 1 ? "record" : "records"} on this page · {state.value.nextCursor ? "More available" : "End of results"}</p>}
      <p className="muted small">
        Removing a student from a route ends only that assignment. Their account, other routes, guardians and attendance
        history stay.
      </p>
      <Loaded state={state}>
        {({ students }) =>
          students.length === 0 ? (
            <Empty text={directory.search ? "No matching students. Try another name or choose All students." : "No students yet. Add a school record or approve a student enrollment request."} />
          ) : (
            <div className="stack">
              {students.map((s) => (
                <StudentCard key={s.studentId} source={source} student={s} commands={commands} />
              ))}
            </div>
          )
        }
      </Loaded>
    </section>
  );
}

export function StudentPage({ source, commands, studentId }: { source: StaffSource; commands: StudentRecordCommands; studentId: string }) {
  const { state } = useStaffQuery<Ready<GetStudentResult>>(source, "students:get", { studentId });
  return <section className="card stack">
    <h1>Student record</h1>
    <a className="btn" href="#/staff/students">All students</a>
    <Loaded state={state}>{({ student }) => <StudentCard key={student.studentId} source={source} student={student} commands={commands} />}</Loaded>
  </section>;
}

function StudentCard({ source, student: s, commands }: { source: StaffSource; student: StudentSummary; commands: StudentRecordCommands }) {
  const invite = useMutation(source);
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>{s.displayName}</h2>
        <a className="small" href={`#/staff/audit/students/${encodeURIComponent(s.studentId)}`}>Student record actions</a>
        <span className="muted small">{s.hasOwnAccount ? "Has own account" : "No phone account"}</span>
      </div>
      <h3 className="small">Routes</h3>
      {s.assignments.length === 0 ? (
        <Empty text="Not on any route." />
      ) : (
        s.assignments.map((a) => <AssignmentRow key={a.assignmentId} source={source} studentName={s.displayName} assignment={a} />)
      )}
      <StudentRecordEntry source={source} commands={commands} student={s} />
      <h3 className="small">Guardians</h3>
      {s.guardians.length === 0 ? (
        <Empty text="No linked guardians." />
      ) : (
        s.guardians.map((g) => <GuardianRow key={g.guardianLinkId} source={source} guardian={g} studentName={s.displayName} />)
      )}
      <button
        type="button"
        className="btn"
        disabled={invite.busy}
        onClick={() => void invite.act("guardianLinks:createInvitation", { studentId: s.studentId, ttlMs: 7 * DAY }, "Guardian invitation created.")}
      >
        Create guardian invitation
      </button>
      <CreatedInvitationHandoff raw={invite.last} purpose="guardian_link" scope={s.displayName} />
      <Outcome outcome={invite.outcome} />
    </article>
  );
}

function AssignmentRow({
  source,
  studentName,
  assignment: a,
}: {
  source: StaffSource;
  studentName: string;
  assignment: StudentSummary["assignments"][number];
}) {
  const { busy, outcome, run } = useMutation(source);
  const [requestId] = useRequestId();
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }}>
      <p className="flush">
        {a.routeLabel}
        {a.direction && ` · ${DIRECTION_LABEL[a.direction]}`} · {a.stopLabel}{" "}
        {a.status === "revoked" && <span className="badge">Removed</span>}
      </p>
      <a className="small" href={`#/staff/audit/assignments/${encodeURIComponent(a.assignmentId)}`}>Assignment actions</a>
      {a.status === "approved" && !open && (
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Remove from this route…
        </button>
      )}
      {a.status === "approved" && open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const message = `Remove ${studentName} from ${a.routeLabel}? They stop seeing this route. Their account, guardians and history stay.`;
            if (window.confirm(message)) {
              void run("routes:removeAssignment", { requestId, assignmentId: a.assignmentId, reason }, "Removed from this route.");
            }
          }}
        >
          <label>
            Reason (required)
            <textarea rows={2} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !reason.trim()}>
            Remove {studentName} from {a.routeLabel}
          </button>
        </form>
      )}
      <Outcome outcome={outcome} />
    </div>
  );
}

function GuardianRow({
  source,
  guardian: g,
  studentName,
}: {
  source: StaffSource;
  guardian: StudentSummary["guardians"][number];
  studentName: string;
}) {
  const { busy, outcome, run } = useMutation(source);
  const [reason, setReason] = useState("");
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }}>
      <p className="flush">
        {g.guardianName} {g.status === "revoked" && <span className="badge">Link removed</span>}
      </p>
      {g.status === "approved" && (
        <div className="row">
          <label style={{ flex: "1 1 12rem" }}>
            Reason to remove link
            <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !reason.trim()}
            style={{ alignSelf: "flex-end" }}
            onClick={() => {
              if (window.confirm(`Remove ${g.guardianName}'s link to ${studentName}? They stop seeing this student's bus.`)) {
                void run("guardianLinks:revoke", { guardianLinkId: g.guardianLinkId, reason }, "Link removed.");
              }
            }}
          >
            Remove link
          </button>
        </div>
      )}
      <Outcome outcome={outcome} />
    </div>
  );
}

// MARK: Attendance

export function AttendancePage({ source }: { source: StaffSource }) {
  const history = useTripHistory(source);
  const { state } = history;
  return (
    <section className="card stack">
      <h1>Attendance</h1>
      <p className="muted small">
        A check-in records a student's QR claim or a staff action. It does not prove a child boarded.
      </p>
      <form className="row" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const from = String(data.get("from") ?? "");
        const through = String(data.get("through") ?? "");
        const end = event.currentTarget.elements.namedItem("through") as HTMLInputElement;
        end.setCustomValidity(from && through && from > through ? "Choose an end date on or after the start date." : "");
        if (end.reportValidity()) history.changeDates(from, through);
      }} onReset={event => {
        const end = event.currentTarget.elements.namedItem("through") as HTMLInputElement;
        end.setCustomValidity("");
        history.changeDates("", "");
      }}>
        <label>From school date<input type="date" name="from" onInput={event => {
          const end = event.currentTarget.form?.elements.namedItem("through") as HTMLInputElement | null;
          end?.setCustomValidity("");
        }} /></label>
        <label>Through school date<input type="date" name="through" onInput={event => event.currentTarget.setCustomValidity("")} /></label>
        <button className="btn" type="submit">Find trips</button>
        <button className="btn" type="reset">Clear dates</button>
      </form>
      <p className="muted small">
        {history.dates.from && `From ${history.dates.from}. `}{history.dates.through && `Through ${history.dates.through}. `}
        {history.order === "service" || history.dates.from || history.dates.through
          ? "Trips without a recorded school date are excluded. Clear dates and choose Server receipt to see them."
          : "Newest server receipts first. School dates and start times are shown separately."}
      </p>
      <div className="row">
        <label>Order
          <select value={history.order} onChange={event => history.changeOrder(event.target.value === "service" ? "service" : "receipt")}>
            <option value="receipt">Server receipt</option>
            <option value="service">School service date</option>
          </select>
        </label>
        <label>
          Trip state
          <select aria-label="Trip state" value={history.filter} onChange={e => history.setFilter(e.target.value as RecentRun["state"] | "")}>
            <option value="">All states</option>
            <option value="scheduled">Scheduled</option>
            <option value="active">Running</option>
            <option value="completed">Finished</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
      </div>
      {state.kind !== "access_unavailable" && (
        <TripContextFilters source={source} scope={history.scope} onChoose={history.changeScope} />
      )}
      {state.kind !== "access_unavailable" && history.scope.student && <label>
        Student record
        <select aria-label="Student record" value={history.recordContext} onChange={e => history.changeRecordContext(e.target.value as StaffTripRecordContext | "")}>
          <option value="">Saved roster or attendance record</option>
          <option value="recorded_boarded">Boarding recorded</option>
          <option value="recorded_not_boarded">Recorded as not boarded</option>
          <option value="no_record">On saved roster, no record</option>
        </select>
      </label>}
      <p className="muted small">Start and receipt times use this device’s time zone.</p>
      <div className="row" aria-label="Trip history pages">
        <button type="button" className="btn" disabled={history.page === 1} onClick={history.first}>Newest trips</button>
        <button type="button" className="btn" disabled={history.page === 1} onClick={history.previous}>Newer trips</button>
        <button type="button" className="btn" disabled={state.kind !== "ready" || !state.value.nextCursor} onClick={history.next}>Older trips</button>
      </div>
      <Loaded state={state}>
        {({ runs, nextCursor }) => <>
          <p className="muted small">Page {history.page} · {runs.length} trips on this page · {nextCursor ? "Older trips available." : "End of matching history."} This is not a total count.</p>
          {runs.length === 0 ? (
            <Empty text={nextCursor ? "No matches on this page. Older trips are available." : "No matching trips."} />
          ) : (
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Trip</th>
                  <th>State</th>
                  <th>School date</th>
                  <th>Started</th>
                  <th>Server receipt</th>
                  {history.scope.student && <th>Selected student</th>}
                  <th>Recorded boarded</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.runId}>
                    <td data-label="Trip">
                      <div>
                        <a href={`#/staff/attendance/${encodeURIComponent(r.runId)}`}>{r.routeLabel}</a>
                        {r.direction && <div className="muted small">{DIRECTION_LABEL[r.direction]}</div>}
                        <div className="muted small">
                          {r.busLabelAtAcceptance === undefined ? "Bus at acceptance unrecorded" : r.busLabelAtAcceptance ?? "Bus unnamed at acceptance"}
                          {r.busLabelAtAcceptance === undefined && r.busLabel && ` · Current device bus: ${r.busLabel}`}
                        </div>
                      </div>
                    </td>
                    <td data-label="State">
                      <span className="badge">{r.state === "active" ? "Running" : r.state === "completed" ? "Finished" : r.state}</span>
                    </td>
                    <td data-label="School date">{r.serviceDate ?? "Not recorded"}</td>
                    <td data-label="Started">{r.startCapturedAtMs === undefined ? "Start time unrecorded" : dateTime(r.startCapturedAtMs)}</td>
                    <td data-label="Server receipt">{dateTime(r.receivedAtMs ?? null)}</td>
                    {history.scope.student && <td data-label="Selected student">
                      <div>
                        <div className="small muted">{r.studentAttendance?.roster
                          ? `${r.studentAttendance.roster.studentDisplayName} · ${r.studentAttendance.roster.stopLabel}`
                          : "No saved roster entry"}</div>
                        {recordText(r.studentAttendance?.checkIn ?? null)}
                      </div>
                    </td>}
                    <td data-label="Recorded boarded">
                      {r.expectedRosterAvailable === true
                        ? `${r.boardedCount} of ${r.assignedCount}`
                        : `${r.boardedCount} recorded · expected count unavailable`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>}
      </Loaded>
    </section>
  );
}

export function RunAttendancePage({ source, runId }: { source: StaffSource; runId: string }) {
  const { state } = useStaffQuery<Ready<RunAttendanceResult>>(source, "checkIns:runAttendance", { runId });
  return (
    <div className="stack">
      <a href="#/staff/attendance" className="small">
        ← Attendance
      </a>
      <Loaded state={state}>
        {(run) => {
          const students = run.expectedRosterAvailable === true
            ? run.students
            : run.students.filter((student) => student.current !== null || student.history.length > 0);
          return (
            <section className="card stack">
              <h1>{run.routeLabel}</h1>
              <a className="small" href={`#/staff/audit/runs/${encodeURIComponent(runId)}`}>Trip actions</a>
              <p className="muted small">
                {runStateLabel(run.runState)} · {run.startCapturedAtMs === undefined
                  ? "Start time unrecorded"
                  : `Started ${dateTime(run.startCapturedAtMs)}`}
                {run.startedAtMs !== null && ` · Server accepted start ${dateTime(run.startedAtMs)}`}
              </p>
              {run.reports && run.reports.length > 0 && (
                <div className="stack">
                  <h2>Driver reports</h2>
                  {run.reports.map((r) => (
                    <p key={r.reportId} className="small">
                      {staffReportText(r)}
                    </p>
                  ))}
                </div>
              )}
              {run.history && run.history.length > 0 && (
                <div className="stack">
                  <h2>Run history</h2>
                  <ol className="stack small" style={{ margin: 0, paddingLeft: "var(--space-xl)" }}>
                    {runHistoryLines(run.history, run.startCapturedAtMs === undefined ? run.startedAtMs : null).map((line, i) => (
                      <li key={i}>
                        <span className="muted">{dateTime(line.atMs)}</span> · {line.text}
                        {line.link && (
                          <div>
                            <a href={`#/staff/attendance/${encodeURIComponent(line.link.runId)}`}>{line.link.label}</a>
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                  {run.historyTruncated && (
                    <p className="muted small">Some roster removals during this run may not be listed here. Use paged Audit history, filtered to assignment records and their server receipt dates, to review older removals.</p>
                  )}
                </div>
              )}
              {run.expectedRosterAvailable !== true && (
                <p className="muted small">Expected roster unavailable. Only recorded attendance is shown; historical membership is unknown.</p>
              )}
              {students.length === 0 ? (
                <Empty text={run.expectedRosterAvailable === true
                  ? "No riders were expected when this trip started."
                  : "No attendance records for this trip."} />
              ) : (
                students.map((s) => (
                  <AttendanceRow key={JSON.stringify([run.runId, s.history[0]?.checkInId ?? s.assignmentId])} source={source} runId={run.runId} active={run.runState === "active"} student={s} />
                ))
              )}
            </section>
          );
        }}
      </Loaded>
    </div>
  );
}

function AttendanceRow({
  source,
  runId,
  active,
  student: s,
}: {
  source: StaffSource;
  runId: string;
  active: boolean;
  student: RunAttendanceStudent;
}) {
  const { busy, outcome, run } = useMutation(source);
  const record = (status: "boarded" | "not_boarded") =>
    void run("checkIns:staffRecord", { runId, assignmentId: s.assignmentId, status }, "Recorded as a staff action.");
  return (
    <article className="card stack" style={{ gap: "var(--space-xs)" }}>
      <div className="row spread">
        <h2>{s.studentDisplayName}</h2>
        <span className="muted small">
          {s.stopLabel}
          {s.seatLabel && ` · seat ${s.seatLabel}`}
        </span>
      </div>
      <p className="status flush">
        <span className={`dot tone-${s.current ? (s.current.status === "boarded" ? "fresh" : "aging") : "unknown"}`} aria-hidden />
        <span>{recordText(s.current)}</span>
      </p>
      {s.driverNote && <p className="muted small">Driver note: {s.driverNote}</p>}
      {s.history.length > 0 && (
        <details>
          <summary className="small">History ({s.history.length})</summary>
          <ol className="small" style={{ margin: 0, paddingLeft: "var(--space-xl)" }}>
            {s.history.map((h) => (
              <li key={h.checkInId}>
                {recordText(h)}
                {h.recordedByName && ` · by ${h.recordedByName}`}
                {h.reason && ` · ${h.reason}`}
              </li>
            ))}
          </ol>
        </details>
      )}
      {active && !s.current && (
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={() => record("boarded")}>
            Record boarded
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => record("not_boarded")}>
            Record not boarded
          </button>
        </div>
      )}
      {s.current && <AttendanceCorrection source={source} runId={runId} assignmentId={s.assignmentId} studentName={s.studentDisplayName} current={s.current} active={active} />}
      <Outcome outcome={outcome} />
    </article>
  );
}

export { AuditPage } from "./AuditPage";
