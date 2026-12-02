import type { AssignmentSummary, CheckInRecord } from "@itssb/contracts";
import { useEffect, useRef, useState } from "react";
import { dateTime } from "../staff/format";
import { directionTitle, familyStudentTitle } from "../tracking/assignmentChoices";
import type { FamilyArgs, FamilyQueryName, FamilySource } from "./familySource";
import { useFamilyTrackingForeground } from "./FamilyTrackingVisibility";
import { currentReceiptState, historyReceiptState, receiptTitle, type ReceiptState } from "./familyReceipts";

type ReadSource = Pick<FamilySource, "watch">;
function useReceiptQuery<T>(source: ReadSource, name: FamilyQueryName, args: FamilyArgs, attempt: number,
  decode: (raw: unknown, assignmentId: string, cursor?: string) => ReceiptState<T>) {
  const key = JSON.stringify(args);
  const [answer, setAnswer] = useState<{ source: ReadSource; key: string; attempt: number; state: ReceiptState<T> } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: ReceiptState<T>) => { if (active) setAnswer({ source, key, attempt, state }); };
    const input = JSON.parse(key) as FamilyArgs;
    let stop = () => {};
    try {
      stop = source.watch(name, input, raw => receive(decode(raw, input.assignmentId!, input.cursor ?? undefined)),
        () => receive({ kind: "failed" }));
    } catch { receive({ kind: "failed" }); }
    return () => { active = false; stop(); };
  }, [source, name, key, attempt, decode]);
  return answer?.source === source && answer.key === key && answer.attempt === attempt
    ? answer.state : { kind: "loading" } as const;
}

interface FamilyTripRecordsProps {
  source: ReadSource;
  assignment: AssignmentSummary;
  expectedRunId: string | null;
  connectionLost: boolean;
  history: boolean;
}

export function FamilyTripRecords(props: FamilyTripRecordsProps) {
  if (!useFamilyTrackingForeground()) return null;
  return <>
    {props.history && <header className="stack-sm">
      <h1>Trip records</h1>
      <p className="muted">
        {familyStudentTitle(props.assignment)} · {directionTitle(props.assignment)} · {props.assignment.routeLabel}
      </p>
    </header>}
    <VisibleRecords key={props.assignment.assignmentId} {...props} />
  </>;
}

function RecordFacts({ record }: { record: CheckInRecord }) {
  return <div className="stack" style={{ gap: "var(--space-xs)" }}>
    <p><strong>{receiptTitle(record)}</strong></p>
    <RecordTimes record={record} />
  </div>;
}
function RecordTimes({ record }: { record: CheckInRecord }) {
  return <>
    {record.originalRecordedAtMs === undefined
      ? <p className="small">Recorded {dateTime(record.recordedAtMs)}</p>
      : <>
        <p className="small">Amended {dateTime(record.recordedAtMs)}</p>
        <p className="small">Original record {dateTime(record.originalRecordedAtMs)}</p>
      </>}
    <p className="small muted">Received by school {dateTime(record.receivedAtMs)}</p>
  </>;
}
function ReadProblem({ state }: { state: ReceiptState<unknown> }) {
  if (state.kind === "signed_out") return <p role="status">Sign in again to view trip records.</p>;
  if (state.kind === "not_permitted") return <p role="status">Trip records are no longer available for this assignment.</p>;
  return null;
}
function VisibleRecords({ source, assignment, expectedRunId, connectionLost, history }: FamilyTripRecordsProps) {
  const [attempt, setAttempt] = useState(0);
  const response = useReceiptQuery(source, "checkIns:forAssignment", { assignmentId: assignment.assignmentId }, attempt, currentReceiptState);
  const current = response.kind === "ready" && response.value.runId !== expectedRunId
    ? { kind: "loading" } as const : response;
  return <section className="card stack" aria-label="Check-in records">
    <h2>{connectionLost ? "Last received check-in record" : "Check-in record"}</h2>
    {current.kind === "loading" && <p role="status">Loading check-in record…</p>}
    {current.kind === "ready" && (current.value.checkIn ? <RecordFacts record={current.value.checkIn} />
      : <p>{current.value.runId ? "No check-in recorded" : "No active trip. Recent trip records remain available."}</p>)}
    {current.kind === "failed" && <div className="stack"><p>Couldn't load the current check-in record.</p>
      <button type="button" className="btn" onClick={() => setAttempt(n => n + 1)}>Try record again</button></div>}
    <ReadProblem state={current} />
    <p className="muted small">A record does not confirm who is on the bus now.</p>
    {history ? <ReceiptHistory source={source} assignment={assignment} connectionLost={connectionLost} />
      : <a className="btn" href="#/trip-records">View trip records</a>}
  </section>;
}
function ReceiptHistory({ source, assignment, connectionLost }: {
  source: ReadSource; assignment: AssignmentSummary; connectionLost: boolean;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const top = useRef<HTMLHeadingElement>(null);
  const cursor = cursors.at(-1);
  const args = { assignmentId: assignment.assignmentId, ...(cursor ? { cursor } : {}) };
  let state = useReceiptQuery(source, "checkIns:receiptsForAssignment", args, attempt, historyReceiptState);
  if (state.kind === "ready" && state.value.nextCursor && cursors.includes(state.value.nextCursor)) state = { kind: "failed" };
  function page(next: string[]) { setCursors(next); top.current?.focus(); }
  return <div className="stack trip-record-history" aria-busy={state.kind === "loading"}>
    <h3 tabIndex={-1} ref={top}>Recent trips · {directionTitle(assignment)}</h3>
    <p className="muted small">Historical records, not current location or custody. Times use this device's time zone.</p>
    {connectionLost && <p role="status">Connection lost. These are the last received records; they may have changed.</p>}
    {state.kind === "loading" && <p role="status">Loading trip records…</p>}
    {state.kind === "ready" && <>
      {state.value.receipts.length === 0 && <div className="stack"><h4>No recent trip records</h4>
        <p>Only trips with a saved roster for this approval appear here. Ask your school for records from an earlier approval.
          A missing record leaves attendance unconfirmed.</p></div>}
      {state.value.receipts.map(receipt => <details key={receipt.runId} data-receipt={receipt.runId} className="card">
        <summary>
          <strong>{receipt.startedAtMs === null ? "Trip start not recorded" : dateTime(receipt.startedAtMs)}</strong>
          <span className="small muted"> · {receipt.checkIn ? receiptTitle(receipt.checkIn) : "No check-in recorded"}</span>
        </summary>
        <div className="stack-sm trip-record-details">
          <h4>{receipt.studentDisplayName} · {receipt.routeLabel}</h4>
          <p>{receipt.stopLabel} · Trip {receipt.state}</p>
          {receipt.startedAtMs !== null && <p className="small">Started {dateTime(receipt.startedAtMs)}</p>}
          {receipt.endedAtMs !== null && <p className="small">Ended {dateTime(receipt.endedAtMs)}</p>}
          <p className="small muted">Roster received {dateTime(receipt.rosterCapturedAtMs)}</p>
          {receipt.checkIn && <RecordTimes record={receipt.checkIn} />}
        </div>
      </details>)}
      <p className="small muted">Latest accepted roster first. Late uploads can arrive after a trip's recorded start.</p>
      <nav className="switcher" aria-label="Trip record pages">
        <button type="button" className="btn" disabled={!cursors.length} onClick={() => page(cursors.slice(0, -1))}>Newer trips</button>
        <button type="button" className="btn" disabled={!state.value.nextCursor} onClick={() => {
          if (state.kind === "ready" && state.value.nextCursor) page([...cursors, state.value.nextCursor]);
        }}>Older trips</button>
      </nav>
    </>}
    {state.kind === "failed" && <div className="stack"><p>Couldn't load these trip records.</p>
      <button type="button" className="btn" onClick={() => setAttempt(n => n + 1)}>Try records again</button>
      {!!cursors.length && <button type="button" className="btn" onClick={() => page(cursors.slice(0, -1))}>Newer trips</button>}
    </div>}
    <ReadProblem state={state} />
  </div>;
}
