import { MAX_STUDENT_NAME_LENGTH, type ListRoutesResult, type StudentAssignmentOptionsResult } from "@itssb/contracts";
import { useState, useSyncExternalStore } from "react";
import { DIRECTION_LABEL } from "./format";
import { mutationOutcome, type StaffSource } from "./source";
import { StudentRecordCommand, type StudentRecordCommands } from "./studentRecordCommand";
import { Loaded, Outcome, type Ready, useStaffQuery } from "./ui";

export function StudentRecordEntry({ source, commands, student }: { source: StaffSource; commands: StudentRecordCommands; student?: { studentId: string; displayName: string } }) {
  const key = student?.studentId ?? "new";
  const [command] = useState(() => {
    let owned = commands.get(key);
    if (!owned) { owned = new StudentRecordCommand(); commands.set(key, owned); }
    return owned;
  });
  const [open, setOpen] = useState(() => command.getSnapshot().submission !== null);
  return open ? <StudentRecordForm source={source} command={command} {...(student ? { student } : {})} onClose={() => setOpen(false)} /> :
    <button type="button" className="btn" onClick={() => setOpen(true)}>{student ? "Add another route or direction" : "Add a student without an account"}</button>;
}

function StudentRecordForm({ source, command, student, onClose }: { source: StaffSource; command: StudentRecordCommand; student?: { studentId: string; displayName: string }; onClose(): void }) {
  const state = useSyncExternalStore(command.subscribe, command.getSnapshot);
  const saved = state.submission?.args;
  const [displayName, setDisplayName] = useState(String(saved?.displayName ?? ""));
  const [routeId, setRouteId] = useState(String(saved?.routeId ?? ""));
  const [stopId, setStopId] = useState(String(saved?.stopId ?? ""));
  const routes = useStaffQuery<Ready<ListRoutesResult>>(source, "routes:list");
  const locked = state.submission !== null;
  const accessUnavailable = (state.answer as { status?: string } | null)?.status === "access_unavailable";
  const accepted = state.resolved && (state.answer as { status?: string } | null)?.status === "accepted";
  const reset = () => { if (command.reset()) { setDisplayName(""); setRouteId(""); setStopId(""); } };
  return <section className="card stack">
    <h3>{student ? `Add a route for ${student.displayName}` : "New school student record"}</h3>
    <p className="muted small">{student ? "Existing routes and guardian links stay unchanged." : "No email, phone or student login is needed. Check the student list first to avoid a duplicate child record. After saving, create a guardian invitation from their card; the school approves each guardian link separately."}</p>
    {locked ? <>
      <p>{state.submission!.summary}</p>
      {accepted ? <p role="status">Saved by the school. {student ? "The new route appears on this student's card." : "Open the saved student to manage guardian invitations and routes."}</p> : state.resolved ? <Outcome outcome={mutationOutcome(state.answer, "Saved by the school.")} /> :
        <p role="status">{state.busy ? "Sending to the school…" : accessUnavailable ? "Access is unavailable. The record may already be saved. Ask a school administrator to restore your access, then retry this exact request. It stays waiting for confirmation." : "Waiting for confirmation. The record may already be saved. Retry this exact request before starting another."}</p>}
      {accepted && <a className="btn" href={`#/staff/students/${encodeURIComponent((state.answer as { studentId: string }).studentId)}`}>Open saved student</a>}
      {state.resolved ? <button type="button" className="btn" onClick={reset}>{accepted ? "Start another request" : "Review and start a new request"}</button> :
        <button type="button" className="btn" disabled={state.busy} onClick={() => void command.send(source, state.submission!)}>Retry same request</button>}
    </> : <>
      {!student && <label>Student's name<input required maxLength={MAX_STUDENT_NAME_LENGTH} value={displayName} onChange={e => setDisplayName(e.target.value)} /></label>}
      <Loaded state={routes.state}>{({ routes: values }) => <>
        <label>Approved route and direction<select value={routeId} onChange={e => { setRouteId(e.target.value); setStopId(""); }}>
          <option value="">Choose a route</option>
          {values.filter(r => r.currentVersion).map(r => <option key={r.routeId} value={r.routeId}>{r.label} · {DIRECTION_LABEL[r.direction]}</option>)}
        </select></label>
        {values.every(r => !r.currentVersion) && <p>No approved routes yet. Approve a route before assigning a student.</p>}
        {routeId && <StopChoice key={routeId} source={source} routeId={routeId} stopId={stopId} onStop={setStopId} canSave={!!student || !!displayName.trim()} onSave={(version, stopLabel) => {
          const route = values.find(r => r.routeId === routeId);
          if (!route) return;
          void command.send(source, {
            name: student ? "students:assign" : "students:createAndAssign",
            args: { ...(student ? { studentId: student.studentId } : { displayName }), routeId, routeVersionId: version, stopId },
            summary: `${student?.displayName ?? displayName} · ${route.label} · ${DIRECTION_LABEL[route.direction]} · ${stopLabel}`,
          });
        }} />}
      </>}</Loaded>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
    </>}
  </section>;
}

function StopChoice({ source, routeId, stopId, onStop, canSave, onSave }: { source: StaffSource; routeId: string; stopId: string; onStop(id: string): void; canSave: boolean; onSave(version: string, stopLabel: string): void }) {
  const { state } = useStaffQuery<Ready<StudentAssignmentOptionsResult>>(source, "students:assignmentOptions", { routeId });
  return <Loaded state={state}>{({ routeVersionId, stops }) => <>
    <label>Approved stop<select value={stopId} onChange={e => onStop(e.target.value)}>
      <option value="">Choose a stop</option>{stops.map(s => <option key={s.stopId} value={s.stopId}>{s.label}</option>)}
    </select></label>
    {stops.length === 0 && <p>This route has no approved stops. Ask the school to review the route.</p>}
    <button type="button" className="btn btn-primary" disabled={!canSave || !stops.some(s => s.stopId === stopId)} onClick={() => {
      const stop = stops.find(s => s.stopId === stopId); if (stop) onSave(routeVersionId, stop.label);
    }}>Save student and route</button>
  </>}</Loaded>;
}
