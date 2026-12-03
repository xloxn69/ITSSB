import type { ChangeStudentStopArgs, StudentStopChangeOptionsResult, StudentSummary } from "@itssb/contracts";
import { useState, useSyncExternalStore } from "react";
import { dateTime } from "./format";
import { mutationOutcome, type StaffSource } from "./source";
import { StudentRecordCommand, type StudentRecordCommands } from "./studentRecordCommand";
import { Loaded, Outcome, type Ready, useStaffQuery } from "./ui";

type Assignment = StudentSummary["assignments"][number];
type Choices = Ready<StudentStopChangeOptionsResult>;

export function StudentStopChange({ source, commands, studentName, assignment }: {
  source: StaffSource;
  commands: StudentRecordCommands;
  studentName: string;
  assignment: Assignment;
}) {
  const [command] = useState(() => {
    const key = `stop:${assignment.assignmentId}`;
    const existing = commands.get(key);
    if (existing) return existing;
    const created = new StudentRecordCommand();
    commands.set(key, created);
    return created;
  });
  const state = useSyncExternalStore(command.subscribe, command.getSnapshot);
  const [open, setOpen] = useState(() => state.submission !== null);
  const close = () => { if (command.reset()) setOpen(false); };

  if (!open) return assignment.status === "approved"
    ? <button type="button" className="btn" onClick={() => setOpen(true)}>Change stop</button>
    : null;
  if (!state.submission) return <StopOptions source={source} assignment={assignment}
    onCancel={close} onConfirm={(args, summary) => void command.send(source, { name: "students:changeStop", args, summary })} />;

  const answer = state.answer as { status?: string; serverNowMs?: number } | null;
  return <section className="card stack" aria-label={`Stop change for ${studentName}`}>
    <h3>Change stop for {studentName}</h3>
    <p>{state.submission.summary}</p>
    {state.resolved ? <>
      {answer?.status === "accepted"
        ? <p role="status">Stop change accepted {dateTime(answer.serverNowMs ?? null)}. Earlier trip records keep their original stop.</p>
        : <Outcome outcome={mutationOutcome(state.answer, "Stop changed.")} />}
      <button type="button" className="btn" onClick={close}>Done</button>
    </> : <>
      <p role="status">{state.busy ? "Sending the stop change…" : answer?.status === "access_unavailable"
        ? "Staff access is unavailable. Restore access and retry to confirm whether the school changed the stop."
        : "The school may have changed the stop. Retry this exact request to confirm."}</p>
      <button type="button" className="btn" disabled={state.busy}
        onClick={() => void command.send(source, state.submission!)}>Retry same stop change</button>
    </>}
  </section>;
}

function StopOptions({ source, assignment, onCancel, onConfirm }: {
  source: StaffSource;
  assignment: Assignment;
  onCancel(): void;
  onConfirm(args: Omit<ChangeStudentStopArgs, "requestId">, summary: string): void;
}) {
  const { state, retry } = useStaffQuery<Choices>(source, "students:stopChangeOptions", { assignmentId: assignment.assignmentId });
  return <section className="card stack" aria-label={`Change stop on ${assignment.routeLabel}`}>
    <h3>Change stop on {assignment.routeLabel}</h3>
    <p className="small muted">The change takes effect for the next trip the school accepts. Earlier trips keep their original stop.</p>
    <Loaded state={state}>{choices =>
      <StopReview key={`${choices.routeVersionId}:${choices.currentStopId}`} choices={choices}
        onConfirm={(stopId, summary) => onConfirm({
          assignmentId: assignment.assignmentId, routeVersionId: choices.routeVersionId,
          expectedStopId: choices.currentStopId, stopId,
        }, summary)} />}</Loaded>
    {state.kind === "failed" && <button type="button" className="btn" onClick={retry}>Retry loading stops</button>}
    <button type="button" className="btn" onClick={onCancel}>Cancel</button>
  </section>;
}

function StopReview({ choices, onConfirm }: { choices: Choices; onConfirm(stopId: string, summary: string): void }) {
  const [selectedId, setSelectedId] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const current = choices.stops.find(stop => stop.stopId === choices.currentStopId);
  const options = choices.stops.filter(stop => stop.stopId !== choices.currentStopId);
  const selected = options.find(stop => stop.stopId === selectedId);
  if (!current || !options.length) return <p>No other approved stop is available on this route.</p>;
  if (reviewing && selected) return <>
    <p>Change from <strong>{current.label}</strong> to <strong>{selected.label}</strong>?</p>
    {selected.instructions && <p>{selected.instructions}</p>}
    <div className="row">
      <button type="button" className="btn btn-primary"
        onClick={() => onConfirm(selected.stopId, `${current.label} → ${selected.label}`)}>Confirm stop change</button>
      <button type="button" className="btn" onClick={() => setReviewing(false)}>Edit stop choice</button>
    </div>
  </>;
  return <>
    <p>Current stop: {current.label}</p>
    <label>New approved stop<select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
      <option value="">Choose a stop</option>
      {options.map(stop => <option key={stop.stopId} value={stop.stopId}>{stop.label}</option>)}
    </select></label>
    <button type="button" className="btn" disabled={!selected} onClick={() => setReviewing(true)}>Review stop change</button>
  </>;
}
