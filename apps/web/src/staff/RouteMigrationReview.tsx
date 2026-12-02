import { MAX_REASON_LENGTH, type DraftDetail, type MigrationStopPlan, type RouteMigrationPlanResult } from "@itssb/contracts";
import { type ReactNode, useState } from "react";
import type { StaffSource } from "./source";
import { Notice, Outcome, useMutation, useStaffQuery } from "./ui";

type Plan = Extract<RouteMigrationPlanResult, { status: "ready" }>;
type PlanAnswer = Plan | Extract<RouteMigrationPlanResult, { status: "not_applicable" }>;

/** "" = not chosen yet; "remove" = remove from the route; otherwise a revision stop's sequence. */
type Choice = "" | "remove" | `${number}`;

/**
 * Approving a route revision (docs/08 §11). When the route has enrolled
 * children, staff decide where each enrolled stop's children go before the
 * new version takes effect. Otherwise this is the ordinary approval (`plain`).
 */
export function RevisionApproval({ source, draft, blocker, plain }: {
  source: StaffSource; draft: DraftDetail; blocker: string | null; plain: ReactNode;
}) {
  const { state } = useStaffQuery<PlanAnswer>(source, "routeMigrations:plan", { draftId: draft.draftId });
  if (state.kind === "loading") return <p className="muted small" aria-busy>Checking enrolled children…</p>;
  if (state.kind === "access_unavailable") return <Notice title="Staff access needed" detail="Sign in with a staff account to approve routes." />;
  if (state.kind !== "ready") {
    return <Notice title="Enrolled children can't be checked" detail="Approval waits until the server answers. Nothing is assumed; reload to try again." />;
  }
  if (state.value.status !== "ready") return <>{plain}</>;
  return <MigrationForm source={source} draft={draft} plan={state.value} blocker={blocker} />;
}

function MigrationForm({ source, draft, plan, blocker }: { source: StaffSource; draft: DraftDetail; plan: Plan; blocker: string | null }) {
  const { busy, outcome, run } = useMutation(source);
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(plan.stops.map((stop) => [stop.stopId, stop.suggestedSequence === null ? "" : `${stop.suggestedSequence}`])));
  const [reason, setReason] = useState("");
  const counts = (kind: "move" | "remove") => plan.stops
    .filter((stop) => kind === "remove" ? choices[stop.stopId] === "remove" : choices[stop.stopId] !== "remove" && choices[stop.stopId] !== "")
    .reduce((sum, stop) => sum + stop.students.length, 0);
  const moving = counts("move");
  const removing = counts("remove");
  const unchosen = plan.stops.filter((stop) => choices[stop.stopId] === "");
  const nextVersion = (plan.currentVersionNumber ?? 1) + 1;
  const why = plan.activeRunId ? "A trip is running on this route now. It keeps the current version; approve after it ends."
    : blocker ?? (unchosen.length > 0 ? `Choose where the children at ${unchosen.map((s) => s.label).join(", ")} go.`
      : removing > 0 && !reason.trim() ? "Give a reason for removing children from this route." : null);
  const approve = () => {
    if (why) return;
    const message = `Approve "${draft.label}" as version ${nextVersion}? ${moving} ${moving === 1 ? "child moves" : "children move"} to the chosen stops`
      + `${removing ? ` and ${removing} ${removing === 1 ? "is" : "are"} removed from this route` : ""}. New trips use this version.`
      + `${plan.shiftsNamingCurrentVersion ? " Drivers need new shifts for it." : ""}`;
    if (!window.confirm(message)) return;
    const stopMapping = plan.stops.map((stop) => ({ stopId: stop.stopId, toSequence: choices[stop.stopId] === "remove" ? null : Number(choices[stop.stopId]) }));
    // The children shown here: the server refuses if anyone enrolled or left since.
    const reviewedAssignmentIds = plan.stops.flatMap((stop) => stop.students.map((s) => s.assignmentId));
    void run("routeMigrations:approveRevision", { draftId: draft.draftId, stopMapping, reviewedAssignmentIds, ...(removing ? { removalReason: reason.trim() } : {}) },
      "Approved. Enrolled children now use the new version; their history and alert choices continue.");
  };
  return <div className="stack">
    <div className="stack flush" role="group" aria-labelledby="enrolled-children">
      <h3 id="enrolled-children">Enrolled children</h3>
      <p className="muted small">
        Version {plan.currentVersionNumber ?? 1} of {plan.routeLabel} has enrolled children. Choose where each stop's children go in this
        revision. Nothing changes until you approve; each child keeps their record, history and alert choices.
      </p>
      {plan.stops.map((stop) => <StopChoice key={stop.stopId} stop={stop} plan={plan} value={choices[stop.stopId] ?? ""} disabled={busy}
        onChange={(value) => setChoices((previous) => ({ ...previous, [stop.stopId]: value }))} />)}
    </div>
    {removing > 0 && <label>
      Reason for removing children (kept on their records)
      <textarea rows={2} value={reason} maxLength={MAX_REASON_LENGTH} disabled={busy} onChange={(e) => setReason(e.target.value)} />
    </label>}
    {plan.shiftsNamingCurrentVersion > 0 && <p className="muted small">
      {plan.shiftsNamingCurrentVersion} current driver {plan.shiftsNamingCurrentVersion === 1 ? "shift names" : "shifts name"} version {plan.currentVersionNumber ?? 1}.
      After approval, approve new shifts so drivers can start version {nextVersion}. Nothing is extended automatically.
    </p>}
    <p className="small" aria-live="polite">{moving} {moving === 1 ? "child moves" : "children move"} · {removing} removed from the route</p>
    <button type="button" className="btn btn-primary" disabled={busy || why !== null} onClick={approve}>Approve with these stop changes</button>
    {why && <p className="muted small">{why}</p>}
    <Outcome outcome={outcome} />
  </div>;
}

function StopChoice({ stop, plan, value, disabled, onChange }: {
  stop: MigrationStopPlan; plan: Plan; value: Choice; disabled: boolean; onChange: (value: Choice) => void;
}) {
  const suggested = stop.suggestedSequence === null ? null : plan.newStops.find((s) => s.sequence === stop.suggestedSequence);
  return <article className="card stack" style={{ gap: "var(--space-xs)" }}>
    <strong>{stop.sequence + 1}. {stop.label}</strong>
    <p className="small flush">{stop.students.map((s) => s.studentDisplayName).join(", ")}</p>
    <label>
      Where these children go
      <select aria-label={`Where children at ${stop.label} go`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Choice)}>
        <option value="" disabled>Choose a stop in the revision…</option>
        {plan.newStops.map((s) => <option key={s.sequence} value={`${s.sequence}`}>{s.sequence + 1}. {s.label}</option>)}
        <option value="remove">Remove them from this route</option>
      </select>
    </label>
    {suggested && <p className="muted small flush">Suggested: {suggested.sequence + 1}. {suggested.label} (same name or nearby). Check it.</p>}
  </article>;
}
