import {
  type AssignmentCheckInResult,
  type EligibleStop,
  type EnrollmentRelationship,
  MAX_ADDRESS_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_STUDENT_NAME_LENGTH,
  normalizeToken,
  type MyAssignmentsResult,
  type MyEnrollmentRequestsResult,
  type MyGuardianLinkRequestsResult,
  type PreviewInvitationResult,
  parseScannedToken,
  type RecordCheckInArgs,
  type RequestStatus,
  type TokenPurpose,
} from "@itssb/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { DIRECTION_LABEL, dateTime } from "../staff/format";
import { type CommandView, checkInLine, clearsOnEdit, commandView, enrollmentRequestArgs, tokenProblemText } from "./enrollmentModel";
import type { FamilyArgs, FamilyQueryName, FamilySource } from "./familySource";
import { currentCheckInRecord } from "./checkInModel";
import { useEnrollmentCommand } from "./useEnrollmentCommand";

/**
 * Family enrollment, guardian linking and trip check-in on the web
 * (docs/09 §4–§6; iOS I05–I08, I17–I18). Every answer comes from the server;
 * a pending request grants nothing, and nothing is shown as sent until the
 * server says so.
 */

type Loadable<T> = { kind: "loading" } | { kind: "ready"; value: T } | { kind: "failed" };

/**
 * A read with an explicit Retry: it subscribes again with the same input.
 * Only the current subscription's answers count, so a late answer for an
 * earlier code or attempt never replaces the current one. Retrying a read
 * never resends a command.
 */
function useFamilyQuery<T>(source: FamilySource, name: FamilyQueryName, args: FamilyArgs | null): Loadable<T> & { retry: () => void } {
  const key = args ? JSON.stringify(args) : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Loadable<T>>({ kind: "loading" });
  useEffect(() => {
    setState({ kind: "loading" });
    if (key === null) return;
    let current = true;
    const stop = source.watch(
      name,
      JSON.parse(key) as FamilyArgs,
      (raw) => { if (current) setState({ kind: "ready", value: raw as T }); },
      () => { if (current) setState({ kind: "failed" }); },
    );
    return () => { current = false; stop(); };
  }, [source, name, key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

function useCommand(source: FamilySource) {
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<CommandView | null>(null);
  async function send(name: Parameters<FamilySource["mutate"]>[0], args: FamilyArgs) {
    setBusy(true);
    try {
      setView(commandView(await source.mutate(name, args)));
    } catch {
      // The server may or may not have it. Say so; the retry reuses the same requestId.
      setView({ kind: "unconfirmed" });
    } finally {
      setBusy(false);
    }
  }
  return { busy, view, send, reset: () => setView(null) };
}

function Card({ title, children, busy }: { title: string; children?: ReactNode; busy?: boolean }) {
  return (
    <section className="card stack" aria-busy={busy}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Problem({ view, purpose, onRetry, retryTitle = "Try again", retryDisabled = false }: {
  view: CommandView; purpose?: TokenPurpose; onRetry?: () => void; retryTitle?: string; retryDisabled?: boolean;
}) {
  switch (view.kind) {
    case "token_problem": {
      const t = tokenProblemText(purpose, view.problem);
      return (
        <Card title={t.title}>
          <p className="muted">{t.detail}</p>
        </Card>
      );
    }
    case "refused":
      return (
        <Card title="Not accepted">
          <p className="muted">{view.message}</p>
        </Card>
      );
    case "signed_out":
      return (
        <Card title="Signed out">
          <p className="muted">Sign in again, then send it again. Nothing was sent.</p>
        </Card>
      );
    case "not_permitted":
      return (
        <Card title="Not available for this account">
          <p className="muted">This account can't do that. Ask your school.</p>
        </Card>
      );
    case "unconfirmed":
      return (
        <Card title="Not confirmed yet">
          <p className="muted">
            We couldn't reach the school's system, so we don't know whether it arrived. Try again: it won't be sent twice.
          </p>
          {onRetry && (
            <button type="button" className="btn btn-primary" onClick={onRetry} disabled={retryDisabled}>
              {retryTitle}
            </button>
          )}
        </Card>
      );
    default:
      return null;
  }
}

/** Accepts a typed code or a pasted link; the server still validates it. */
function CodeField({
  purpose,
  label,
  initial,
  onCode,
  disabled = false,
}: {
  purpose: TokenPurpose;
  label: string;
  initial: string;
  onCode: (token: string | null) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(initial);
  const token = text.trim() ? parseScannedToken(text, purpose, [location.host]) : null;
  useEffect(() => onCode(token), [token, onCode]);
  return (
    <label>
      {label}
      <input
        disabled={disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="ABCD-EFGH-JKMN-PQRS-TVWX"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        inputMode="text"
      />
      {text.trim() && !token && <span className="error-text small">That doesn't look like a code. Check it and try again.</span>}
    </label>
  );
}

// MARK: Join a route

type EnrollmentDraft = { relationship: EnrollmentRelationship | ""; applicantName: string; name: string; address: string; stopId: string; note: string };

export function JoinPage({ source, initialCode }: { source: FamilySource; initialCode: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [draft, setDraft] = useState<EnrollmentDraft>({ relationship: "", applicantName: "", name: "", address: "", stopId: "", note: "" });
  const [codeGeneration, setCodeGeneration] = useState(0);
  const command = useEnrollmentCommand(source);
  const preview = useFamilyQuery<PreviewInvitationResult>(source, "enrollment:previewInvitation", token ? { token } : null);
  // The invitation can expire or its query can fail after submission. Keep
  // the reviewed route and mounted form available to reconcile that command.
  const [submittedPreview, setSubmittedPreview] = useState<PreviewInvitationResult | null>(null);
  const result = command.locked ? submittedPreview : preview.kind === "ready" ? preview.value : null;
  const startAnotherRequest = () => {
    if (!command.startAnotherRequest()) return;
    setToken(null);
    setDraft({ relationship: "", applicantName: "", name: "", address: "", stopId: "", note: "" });
    setSubmittedPreview(null);
    setCodeGeneration((generation) => generation + 1);
  };
  return (
    <div className="stack">
      <header className="stack" style={{ gap: "var(--space-xs)" }}>
        <h1>Join a route</h1>
        <p className="muted">Choose who is requesting access. The school verifies every relationship before bus tracking is available.</p>
      </header>
      <section className="card stack">
        <h2>Who is this request for?</h2>
        <label className="choice">
          <input type="radio" name="relationship" value="guardian" checked={draft.relationship === "guardian"} disabled={command.locked}
            onChange={() => { if (!command.locked) { setDraft({ ...draft, relationship: "guardian" }); command.edited(); } }} />
          <span>I'm a parent or guardian requesting my child's enrollment</span>
        </label>
        <label className="choice">
          <input type="radio" name="relationship" value="student" checked={draft.relationship === "student"} disabled={command.locked}
            onChange={() => { if (!command.locked) { setDraft({ ...draft, relationship: "student" }); command.edited(); } }} />
          <span>I'm a student joining my route</span>
        </label>
        <a className="btn" href="#/link">Already have a guardian code? Connect to your child</a>
        <p className="muted small">A guardian uses their own sign-in. Children can have a school record without a phone or personal account.</p>
      </section>
      <section className="card stack">
        <CodeField key={codeGeneration} purpose="route_enrollment" label="Route code"
          initial={codeGeneration === 0 ? initialCode : ""} onCode={setToken} disabled={command.locked} />
      </section>
      {!command.locked && token && preview.kind === "loading" && <Card title="Checking the code…" busy />}
      {!command.locked && preview.kind === "failed" && (
        <Card title="Couldn't check the code">
          <p className="muted">Check your connection, then retry. Your code and answers stay here.</p>
          <button type="button" className="btn btn-primary" onClick={preview.retry}>Retry checking the code</button>
        </Card>
      )}
      {token && result && <PreviewResult token={token} result={result} command={command} draft={draft} onDraft={setDraft}
        onSubmitting={() => setSubmittedPreview(result)} onStartAnother={startAnotherRequest} />}
    </div>
  );
}

function PreviewResult({ token, result, command, draft, onDraft, onSubmitting, onStartAnother }: {
  token: string; result: PreviewInvitationResult; command: ReturnType<typeof useEnrollmentCommand>;
  draft: EnrollmentDraft; onDraft: (draft: EnrollmentDraft) => void;
  onSubmitting: () => void;
  onStartAnother: () => void;
}) {
  if (result.status === "token_problem") return <Problem view={{ kind: "token_problem", problem: result.problem }} purpose="route_enrollment" />;
  if (result.status === "access_unavailable") return <Problem view={{ kind: "signed_out" }} />;
  if (!draft.relationship) return null;
  return <RequestForm token={token} preview={result} command={command} draft={draft} onDraft={onDraft}
    onSubmitting={onSubmitting} onStartAnother={onStartAnother} />;
}

function RequestForm({
  command,
  token,
  preview,
  draft,
  onDraft,
  onSubmitting,
  onStartAnother,
}: {
  command: ReturnType<typeof useEnrollmentCommand>;
  token: string;
  preview: Extract<PreviewInvitationResult, { status: "ready" }>;
  draft: EnrollmentDraft;
  onDraft: (draft: EnrollmentDraft) => void;
  onSubmitting: () => void;
  onStartAnother: () => void;
}) {
  // The draft lives only in this page's memory: never in the URL or storage.
  const { relationship, applicantName, name, address, stopId, note } = draft;
  const edit = (change: Partial<EnrollmentDraft>) => { if (!command.locked) onDraft({ ...draft, ...change }); };
  const { busy, view, locked } = command;
  const valid = relationship && (relationship !== "guardian" || applicantName.trim()) && name.trim() && address.trim() && stopId !== "";
  const submit = () => {
    if (!valid || locked) return;
    onSubmitting();
    void command.send("enrollment:request", (requestId) =>
      enrollmentRequestArgs({ requestId, token, relationship: relationship || undefined,
        ...(relationship === "guardian" ? { applicantName } : {}), studentName: name, address, stopId, note }));
  };

  if (view?.kind === "sent") {
    return (
      <Card title="Request sent">
        <p>The school has your {relationship === "guardian" ? "guardian" : "student"} request for {name} on {preview.routeLabel} ({DIRECTION_LABEL[preview.direction]}). You'll be able to track the bus once it's approved.</p>
        <p className="muted small">Until then, this account can't see the bus.</p>
        <a className="btn" href="#/requests">
          See my requests
        </a>
        <button type="button" className="btn" onClick={onStartAnother}>Start another request</button>
      </Card>
    );
  }
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onChange={() => {
        if (clearsOnEdit(view)) command.edited();
      }}
    >
      <h2>
        {preview.routeLabel} <span className="muted">· {DIRECTION_LABEL[preview.direction]}</span>
      </h2>
      <p className="muted small">Code valid until {dateTime(preview.expiresAtMs)}.</p>
      <div className="stack" style={{ gap: "var(--space-xs)" }}>
        <p>Signed-in account: {preview.applicantAccount?.displayName ?? "Name unavailable"}</p>
        <p className="muted small">{preview.applicantAccount?.verifiedEmail
          ? `Verified email: ${preview.applicantAccount.verifiedEmail}`
          : "Verified email is unavailable here. The school must verify your identity separately."}</p>
        <p className="muted small">{relationship === "guardian" ? "Your account will receive guardian access to this child." : relationship === "student" ? "Requesting this student's own account access." : "Choose parent/guardian or student above before sending."}</p>
      </div>
      {relationship === "guardian" && <label>Your name
        <input disabled={locked} value={applicantName} maxLength={MAX_STUDENT_NAME_LENGTH} onChange={(e) => edit({ applicantName: e.target.value })} autoComplete="name" />
      </label>}
      <label>
        Student's name
        <input disabled={locked} value={name} maxLength={MAX_STUDENT_NAME_LENGTH} onChange={(e) => edit({ name: e.target.value })} autoComplete="off" />
      </label>
      <label>
        Home address
        <input disabled={locked} value={address} maxLength={MAX_ADDRESS_LENGTH} onChange={(e) => edit({ address: e.target.value })} autoComplete="street-address" />
        <span className="muted small">Only school staff see this. It's used to check the right stop.</span>
      </label>
      <fieldset disabled={locked} className="stack flush" style={{ border: "none", padding: 0, gap: "var(--space-xs)" }}>
        <legend>Pickup stop</legend>
        {preview.stops.map((s: EligibleStop) => (
          <label key={s.stopId} className="choice">
            <input type="radio" name="stop" value={s.stopId} checked={stopId === s.stopId} onChange={() => edit({ stopId: s.stopId })} />
            <span>
              {s.label}
              {s.instructions && <span className="muted small"> · {s.instructions}</span>}
            </span>
          </label>
        ))}
        <label className="choice">
          <input type="radio" name="stop" value="none" checked={stopId === "none"} onChange={() => edit({ stopId: "none" })} />
          <span>None of these fit — the school will choose</span>
        </label>
      </fieldset>
      <label>
        Note for the school (optional)
        <textarea disabled={locked} rows={2} value={note} maxLength={MAX_NOTE_LENGTH} onChange={(e) => edit({ note: e.target.value })} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={locked || !valid}>
        {busy ? "Sending…" : "Send request"}
      </button>
      {locked && <p className="muted small">Your submitted details are locked until we confirm the result. Retry sends this exact request.</p>}
      {view && <Problem view={view} purpose="route_enrollment" onRetry={() => void command.retry()} retryTitle="Retry sending this request" retryDisabled={busy} />}
    </form>
  );
}

// MARK: My requests

const STATUS_TEXT: Record<RequestStatus, string> = {
  pending: "Waiting for the school",
  approved: "Approved",
  rejected: "Not approved",
};

export function RequestsPage({ source }: { source: FamilySource }) {
  const [attempt, setAttempt] = useState(0);
  return <RequestsContent key={attempt} source={source} retry={() => setAttempt(value => value + 1)} />;
}

function RequestsContent({ source, retry }: { source: FamilySource; retry: () => void }) {
  const enrollment = useFamilyQuery<MyEnrollmentRequestsResult>(source, "enrollment:myRequests", {});
  const links = useFamilyQuery<MyGuardianLinkRequestsResult>(source, "guardianLinks:myRequests", {});
  if (enrollment.kind === "failed" || links.kind === "failed") {
    return (
      <Card title="Couldn't load your requests">
        <p className="muted">Check your connection. Retrying this list won't send another request.</p>
        <button type="button" className="btn" onClick={retry}>Try again</button>
      </Card>
    );
  }
  if (enrollment.kind === "loading" || links.kind === "loading") return <Card title="Loading your requests…" busy />;
  if (enrollment.value.status !== "ready" || links.value.status !== "ready") return <Problem view={{ kind: "signed_out" }} />;
  const routes = enrollment.value.requests;
  const guardian = links.value.requests;
  return (
    <div className="stack">
      <h1>My requests</h1>
      {routes.length === 0 && guardian.length === 0 && (
        <Card title="No requests yet">
          <p className="muted">Use a route code to join a route, or a guardian code to link a student.</p>
          <div className="row"><a className="btn" href="#/join">Enter a route code</a><a className="btn" href="#/link">Enter a guardian code</a></div>
        </Card>
      )}
      {routes.map((r) => (
        <section key={r.enrollmentRequestId} className="card stack" style={{ gap: "var(--space-xs)" }}>
          <div className="row spread">
            <h2>{r.studentName}</h2>
            <span className="badge">{STATUS_TEXT[r.status]}</span>
          </div>
          <p className="muted small">{r.relationship === "guardian" ? "Guardian access" : r.relationship === "student" ? "Student's own account" : "Relationship awaiting school verification"}</p>
          <p className="muted small">
            {r.routeLabel} · {DIRECTION_LABEL[r.direction]} · {r.requestedStopLabel ?? "Stop chosen by the school"} · sent{" "}
            {dateTime(r.submittedAtMs)}
          </p>
          {r.status === "pending" && <p className="small">You can't see this bus until the school approves.</p>}
          {r.status === "approved" && (
            <a className="btn" href="#/">
              Choose an approved trip
            </a>
          )}
          {r.decisionReason && <p className="small">School's reason: {r.decisionReason}</p>}
          <RequestHelp status={r.status} details={`Route request for ${r.studentName}, ${r.routeLabel}. Submitted ${dateTime(r.submittedAtMs)}. Status: ${STATUS_TEXT[r.status]}. ${r.decisionReason ?? ""}`} />
        </section>
      ))}
      {guardian.map((r) => (
        <section key={r.linkRequestId} className="card stack" style={{ gap: "var(--space-xs)" }}>
          <div className="row spread">
            <h2>{r.studentDisplayName ?? "Student link"}</h2>
            <span className="badge">{STATUS_TEXT[r.status]}</span>
          </div>
          <p className="muted small">Guardian link · sent {dateTime(r.submittedAtMs)}</p>
          {r.status === "pending" && <p className="small">The school checks its records before approving.</p>}
          {r.decisionReason && <p className="small">School's reason: {r.decisionReason}</p>}
          {r.status === "approved" && <a className="btn" href="#/">Choose an approved trip</a>}
          <RequestHelp status={r.status} details={`Guardian link request${r.studentDisplayName ? ` for ${r.studentDisplayName}` : ""}. Submitted ${dateTime(r.submittedAtMs)}. Status: ${STATUS_TEXT[r.status]}. ${r.decisionReason ?? ""}`} />
        </section>
      ))}
    </div>
  );
}

function RequestHelp({ status, details }: { status: RequestStatus; details: string }) {
  const [feedback, setFeedback] = useState("");
  return <details>
    <summary>Ask the school for help</summary>
    {status === "rejected" && <p>Ask the school to review the reason and tell you which details or invitation to use next.</p>}
    <p>Contact your school's office using its usual phone number, email or family portal. ITSSB doesn't have the school's contact details.</p>
    <p className="small">{details}</p>
    <button type="button" className="btn" onClick={async () => {
      try { await navigator.clipboard.writeText(details); setFeedback("Request details copied."); }
      catch { setFeedback("Couldn't copy. Select the request details above and copy them manually."); }
    }}>Copy request details</button>
    <p className="small" role="status">{feedback}</p>
    <p className="muted small">Copying doesn't change or resend your request.</p>
  </details>;
}

// MARK: Link a student

export function LinkPage({ source, initialCode }: { source: FamilySource; initialCode: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [codeGeneration, setCodeGeneration] = useState(0);
  const command = useEnrollmentCommand(source);
  const { busy, view, locked } = command;
  const submit = () => token && name.trim() && void command.send("guardianLinks:request", (requestId) => ({ requestId, token, guardianName: name }));
  if (view?.kind === "sent") {
    return (
      <Card title="Request sent">
        <p>The school will check its records. You'll see the student here once they approve.</p>
        <a className="btn" href="#/requests">
          See my requests
        </a>
        <button type="button" className="btn" onClick={() => {
          if (!command.startAnotherRequest()) return;
          setToken(null);
          setName("");
          setCodeGeneration((generation) => generation + 1);
        }}>Start another request</button>
      </Card>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onChange={command.edited}
    >
      <header className="stack" style={{ gap: "var(--space-xs)" }}>
        <h1>Link a student</h1>
        <p className="muted">Use the guardian code the school gave you. Each code works once, for one student.</p>
      </header>
      <section className="card stack">
        <CodeField key={codeGeneration} purpose="guardian_link" label="Guardian code"
          initial={codeGeneration === 0 ? initialCode : ""} onCode={setToken} disabled={locked} />
        <label>
          Your name
          <input disabled={locked} value={name} maxLength={MAX_STUDENT_NAME_LENGTH} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <button type="submit" className="btn btn-primary" disabled={locked || !token || !name.trim()}>
          {busy ? "Sending…" : "Send link request"}
        </button>
      </section>
      {locked && <p className="muted small">Your submitted details are locked until we confirm the result. Retry sends this exact request.</p>}
      {view && <Problem view={view} purpose="guardian_link" onRetry={() => void command.retry()} retryTitle="Retry sending this request" retryDisabled={busy} />}
    </form>
  );
}

// MARK: Join as staff (docs/12 §1)

/**
 * Redeems a staff invitation for the signed-in person. Only a sign-in that
 * isn't linked to any account can join; the server checks the code.
 */
export function StaffInvitePage({ source, initialCode = "" }: { source: FamilySource; initialCode?: string }) {
  const [text, setText] = useState(initialCode);
  const { busy, view, send } = useCommand(source);
  const token = normalizeToken(text);
  const submit = () => token && void send("staffInvitations:redeem", { token });
  if (view?.kind === "sent") {
    return (
      <Card title="You're on the staff team">
        <p>Your staff account is ready.</p>
        <a className="btn btn-primary" href="#/staff/routes">
          Open the staff console
        </a>
      </Card>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <header className="stack" style={{ gap: "var(--space-xs)" }}>
        <h1>Join as staff</h1>
        <p className="muted">Enter the staff invitation code a staff member gave you. It works once.</p>
      </header>
      <section className="card stack">
        <label>
          Staff invitation code
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="ABCD-EFGH-JKMN-PQRS-TVWX"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
          />
          {text.trim() && !token && <span className="error-text small">That doesn't look like a code. Check it and try again.</span>}
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !token}>
          {busy ? "Checking…" : "Join as staff"}
        </button>
      </section>
      {view && <Problem view={view} onRetry={submit} />}
    </form>
  );
}

// MARK: Check in

const time = (ms: number) => new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(ms);

export function CheckInPage({ source, initialCode }: { source: FamilySource; initialCode: string }) {
  const assignments = useFamilyQuery<MyAssignmentsResult>(source, "tracking:myAssignments", {});
  if (assignments.kind === "loading") return <Card title="Finding your trip…" busy />;
  if (assignments.kind === "failed") {
    return (
      <Card title="Couldn't find your trip">
        <p className="muted">Check your connection, then retry. If you still can't check in, ask the driver to record you.</p>
        <button type="button" className="btn btn-primary" onClick={assignments.retry}>Retry finding your trip</button>
      </Card>
    );
  }
  const own = assignments.value.status === "ready" ? assignments.value.assignments.filter((a) => a.relationship === "self") : [];
  if (own.length === 0) {
    return (
      <Card title="Check-in is for students">
        <p className="muted">
          Only a student's own approved account can check in. Guardians can't check someone in from home.
        </p>
      </Card>
    );
  }
  return (
    <div className="stack">
      <h1>Check in</h1>
      {own.map((a) => (
        <AssignmentCheckIn key={a.assignmentId} source={source} assignmentId={a.assignmentId} routeLabel={a.routeLabel} initialCode={initialCode} />
      ))}
    </div>
  );
}

function AssignmentCheckIn({
  source,
  assignmentId,
  routeLabel,
  initialCode,
}: {
  source: FamilySource;
  assignmentId: string;
  routeLabel: string;
  initialCode: string;
}) {
  const trip = useFamilyQuery<AssignmentCheckInResult>(source, "checkIns:forAssignment", { assignmentId });
  const lastRun = useRef<string | null | undefined>(undefined);
  const seedCode = useRef(initialCode);
  if (trip.kind === "loading") return <Card title={`${routeLabel}: checking your trip…`} busy />;
  if (trip.kind === "failed") {
    return (
      <Card title={routeLabel}>
        <p className="muted">Couldn't load this trip. Check your connection, then retry. If you still can't check in, ask the driver to record you.</p>
        <button type="button" className="btn btn-primary" onClick={trip.retry}>Retry loading this trip</button>
      </Card>
    );
  }
  if (trip.value.status !== "ready") {
    return (
      <Card title={routeLabel}>
        <p className="muted">Couldn't load this trip. Ask the driver to record you if you can't check in.</p>
      </Card>
    );
  }
  if (lastRun.current !== undefined && lastRun.current !== trip.value.runId) seedCode.current = "";
  lastRun.current = trip.value.runId;
  return <RunCheckIn key={JSON.stringify([assignmentId, trip.value.runId])} source={source}
    routeLabel={routeLabel} initialCode={seedCode.current} trip={trip.value} />;
}

/** Transient commands belong to exactly one assignment/run lifetime. */
function RunCheckIn({ source, routeLabel, initialCode, trip }: {
  source: FamilySource;
  routeLabel: string;
  initialCode: string;
  trip: Extract<AssignmentCheckInResult, { status: "ready" }>;
}) {
  const { runId, checkIn } = trip;
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<CommandView | null>(null);
  const pending = useRef<RecordCheckInArgs | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const receipt = view?.kind === "sent" ? view.checkIn : null;
  // Capture time can be earlier for an offline correction. Acceptance time
  // orders records; the subscription is authoritative when times are equal.
  const recorded = currentCheckInRecord(checkIn, receipt);
  const unresolved = busy || view?.kind === "unconfirmed";

  async function retryPendingSubmission() {
    const command = pending.current;
    if (!command || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    let result: CommandView;
    try {
      result = commandView(await source.mutate("checkIns:record", { ...command }));
    } catch {
      result = { kind: "unconfirmed" };
    }
    if (!mounted.current || pending.current !== command) return;
    inFlight.current = false;
    setBusy(false);
    setView(result);
    if (result.kind !== "unconfirmed") pending.current = null;
  }

  function submit(text: string | null) {
    if (!runId || pending.current || inFlight.current || recorded) return;
    const code = text && parseScannedToken(text, "trip_check_in", [location.host]);
    if (!code) {
      setView({ kind: "token_problem", problem: "invalid" });
      return;
    }
    pending.current = { requestId: crypto.randomUUID(), token: code, runId };
    void retryPendingSubmission();
  }

  return (
    <section className="card stack">
      <h2>{routeLabel}</h2>
      {!runId ? (
        <p className="muted">Your bus isn't running a trip now, so there's nothing to check in to.</p>
      ) : recorded ? (
        <>
          <p className="status flush">
            <span className={`dot tone-${recorded.status === "boarded" ? "fresh" : "aging"}`} aria-hidden />
            <span>{checkInLine(recorded, time)}</span>
          </p>
          {view?.kind === "sent" && view.status === "already_recorded" && view.checkIn?.checkInId === recorded.checkInId && (
            <p className="muted small">A check-in record already existed for this trip. Nothing new was added.</p>
          )}
          <p className="muted small">This is a check-in record. It doesn't prove who got on the bus.</p>
        </>
      ) : (
        <>
          <p className="muted">Scan the check-in code on the bus screen, or type it.</p>
          <CameraScan disabled={unresolved} onCode={(text) => {
            if (pending.current || inFlight.current) return;
            if (!parseScannedToken(text, "trip_check_in", [location.host])) {
              setView({ kind: "refused", code: "invalid_scan", message: "Use the check-in code on the bus. Scan again, or type that code below." });
              return;
            }
            submit(text);
          }} />
          <CodeField purpose="trip_check_in" label="Check-in code" initial={initialCode} onCode={setToken} disabled={unresolved} />
          <button type="button" className="btn btn-primary" disabled={unresolved || !token} onClick={() => submit(token)}>
            {busy ? "Checking in…" : "Check in"}
          </button>
          {view && view.kind !== "sent" && <Problem view={view} purpose="trip_check_in" onRetry={() => void retryPendingSubmission()} />}
          <p className="muted small">No phone or no connection? The driver can record you.</p>
        </>
      )}
    </section>
  );
}

/**
 * Reads one QR code with the browser's BarcodeDetector where it exists
 * (Chrome on Android). It stops after the first read, so repeated frames
 * can't send repeated check-ins.
 */
function CameraScan({ onCode, disabled = false }: { onCode: (text: string) => void; disabled?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef(onCode);
  latest.current = onCode;
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Detector = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } })
    .BarcodeDetector;
  useEffect(() => {
    if (!on || !Detector || disabled) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    const detector = new Detector({ formats: ["qr_code"] });
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped || !video.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        video.current.srcObject = stream;
        await video.current.play();
        while (!stopped) {
          const found = await detector.detect(video.current);
          if (stopped) break;
          const first = found[0]?.rawValue;
          if (first) {
            stopped = true;
            setOn(false);
            latest.current(first);
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        if (stopped) return;
        setError("The camera isn't available. Type the code instead.");
        setOn(false);
      }
    })();
    return () => {
      stopped = true;
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, [on, Detector, disabled]);
  if (!Detector) return null;
  return (
    <div className="stack">
      {on ? (
        <>
          <video ref={video} muted playsInline className="card" style={{ width: "100%" }} />
          <button type="button" className="btn" onClick={() => setOn(false)}>
            Stop camera
          </button>
        </>
      ) : (
        <button type="button" className="btn" disabled={disabled} onClick={() => setOn(true)}>
          Scan with camera
        </button>
      )}
      {error && <p className="error-text small">{error}</p>}
    </div>
  );
}

/** Persistent destinations on every family page, including recovery states. */
export function FamilyActions({ currentPage = null }: { currentPage?: string | null }) {
  return (
    <nav className="switcher" aria-label="Family actions">
      <a className="chip" href="#/" aria-current={currentPage === null ? "page" : undefined}>
        Track
      </a>
      <a className="chip" href="#/join" aria-current={currentPage === "join" ? "page" : undefined}>
        Join a route
      </a>
      <a className="chip" href="#/link" aria-current={currentPage === "link" ? "page" : undefined}>
        Link a student
      </a>
      <a className="chip" href="#/checkin" aria-current={currentPage === "checkin" ? "page" : undefined}>
        Check in
      </a>
      <a className="chip" href="#/requests" aria-current={currentPage === "requests" ? "page" : undefined}>
        My requests
      </a>
    </nav>
  );
}

