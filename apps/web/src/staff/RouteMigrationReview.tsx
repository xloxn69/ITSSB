import { MAX_REASON_LENGTH, type DraftDetail, type MigrationStopPlan, type RouteMigrationPlanResult } from "@itssb/contracts";
import { type ReactNode, useState } from "react";
import type { StaffArgs, StaffSource } from "./source";
import { Notice, useStaffQuery } from "./ui";

type Plan = Extract<RouteMigrationPlanResult, { status: "ready" }>;
type PlanAnswer = Plan | Extract<RouteMigrationPlanResult, { status: "not_applicable" }>;

/** "" = not chosen yet; "remove" = remove from the route; otherwise a revision stop's sequence. */
type Choice = "" | "remove" | `${number}`;

/** The children a stop's choice was made for; the live plan can change them. */
const members = (stop: MigrationStopPlan) => stop.students.map((s) => s.assignmentId).sort().join(" ");

/**
 * Approving a route revision (docs/08 §11). When the route has enrolled
 * children, staff decide where each enrolled stop's children go before the
 * new version takes effect. Otherwise this is the ordinary approval (`plain`).
 */
export function RevisionApproval({ source, draft, blocker, plain, locked, onApprove }: {
  source: StaffSource; draft: DraftDetail; blocker: string | null; plain: ReactNode;
  locked: boolean; onApprove: MigrationApproval;
}) {
  const { state } = useStaffQuery<PlanAnswer>(source, "routeMigrations:plan", { draftId: draft.draftId });
  if (state.kind === "loading") return <p className="muted small" aria-busy>Checking enrolled children…</p>;
  if (state.kind === "access_unavailable") return <Notice title="Staff access needed" detail="Sign in with a staff account to approve routes." />;
  if (state.kind !== "ready") {
    return <Notice title="Enrolled children can't be checked" detail="Approval waits until the server answers. Nothing is assumed; reload to try again." />;
  }
  if (state.value.status !== "ready") return <>{plain}</>;
  return <MigrationForm draft={draft} plan={state.value} blocker={blocker} locked={locked} onApprove={onApprove} />;
}

export type MigrationApproval = (args: StaffArgs, message: string) => void;

function MigrationForm({ draft, plan, blocker, locked, onApprove }: {
  draft: DraftDetail; plan: Plan; blocker: string | null; locked: boolean; onApprove: MigrationApproval;
}) {
  const [picked, setPicked] = useState<Record<string, { choice: Choice; members: string }>>(() =>
    Object.fromEntries(plan.stops.map((stop) => [stop.stopId, { choice: stop.suggestedSequence === null ? "" : `${stop.suggestedSequence}`, members: members(stop) }])));
  const [reason, setReason] = useState("");
  const [reviewReason, setReviewReason] = useState("");
  const needsReviewReason = draft.checks.some(check => check.severity === "warning");
  // A choice holds only for the children it was made for: when an enrollment
  // or removal changes a stop's children, staff choose again.
  const changed = (stop: MigrationStopPlan) => {
    const p = picked[stop.stopId];
    return p !== undefined && p.choice !== "" && p.members !== members(stop);
  };
  const choiceOf = (stop: MigrationStopPlan): Choice => {
    const p = picked[stop.stopId];
    return p && p.members === members(stop) ? p.choice : "";
  };
  const counts = (kind: "move" | "remove") => plan.stops
    .filter((stop) => kind === "remove" ? choiceOf(stop) === "remove" : choiceOf(stop) !== "remove" && choiceOf(stop) !== "")
    .reduce((sum, stop) => sum + stop.students.length, 0);
  const moving = counts("move");
  const removing = counts("remove");
  const unchosen = plan.stops.filter((stop) => choiceOf(stop) === "");
  const nextVersion = (plan.currentVersionNumber ?? 1) + 1;
  const why = plan.activeRunId ? "A trip is running on this route now. It keeps the current version; approve after it ends."
    : blocker ?? (needsReviewReason && !reviewReason.trim() ? "Explain why the route warning is acceptable."
      : unchosen.length > 0 ? `Choose where the children at ${unchosen.map((s) => s.label).join(", ")} go.`
      : removing > 0 && !reason.trim() ? "Give a reason for removing children from this route." : null);
  const approve = () => {
    if (locked || why) return;
    const message = `Approve "${draft.label}" as version ${nextVersion}? ${moving} ${moving === 1 ? "child moves" : "children move"} to the chosen stops`
      + `${removing ? ` and ${removing} ${removing === 1 ? "is" : "are"} removed from this route` : ""}. New trips use this version.`
      + `${plan.shiftsNamingCurrentVersion ? " Drivers need new shifts for it." : ""}`;
    if (!window.confirm(message)) return;
    const stopMapping = plan.stops.map((stop) => ({ stopId: stop.stopId, toSequence: choiceOf(stop) === "remove" ? null : Number(choiceOf(stop)) }));
    const reviewedAssignmentStops = plan.stops.flatMap(stop =>
      stop.students.map(student => ({ assignmentId: student.assignmentId, stopId: stop.stopId })));
    const reviewedAssignmentIds = reviewedAssignmentStops.map(entry => entry.assignmentId);
    onApprove({ draftId: draft.draftId, stopMapping, reviewedAssignmentIds, reviewedAssignmentStops,
      ...(removing ? { removalReason: reason.trim() } : {}),
      ...(reviewReason.trim() ? { reviewReason: reviewReason.trim() } : {}) },
      "Approved. Enrolled children now use the new version; their history and alert choices continue.");
  };
  return <div className="stack">
    <div className="stack flush" role="group" aria-labelledby="enrolled-children">
      <h3 id="enrolled-children">Enrolled children</h3>
      <p className="muted small">
        Version {plan.currentVersionNumber ?? 1} of {plan.routeLabel} has enrolled children. Choose where each stop's children go in this
        revision. Nothing changes until you approve; each child keeps their record, history and alert choices.
      </p>
      {plan.stops.map((stop) => <StopChoice key={stop.stopId} stop={stop} plan={plan} value={choiceOf(stop)} changed={changed(stop)} disabled={locked}
        onChange={(value) => setPicked((previous) => ({ ...previous, [stop.stopId]: { choice: value, members: members(stop) } }))} />)}
    </div>
    <label>
      Reason for approving{needsReviewReason ? " (required for warnings)" : " (optional)"}
      <textarea rows={3} value={reviewReason} maxLength={MAX_REASON_LENGTH} disabled={locked}
        onChange={e => setReviewReason(e.target.value)} />
    </label>
    {needsReviewReason && <p className="muted small">Locate the warning and explain why the proposed road or stop is acceptable. A missing GPS stretch remains unknown after approval.</p>}
    {removing > 0 && <label>
      Reason for removing children (kept on their records)
      <textarea rows={2} value={reason} maxLength={MAX_REASON_LENGTH} disabled={locked} onChange={(e) => setReason(e.target.value)} />
    </label>}
    {plan.shiftsNamingCurrentVersion > 0 && <p className="muted small">
      {plan.shiftsNamingCurrentVersion} current driver {plan.shiftsNamingCurrentVersion === 1 ? "shift names" : "shifts name"} version {plan.currentVersionNumber ?? 1}.
      After approval, approve new shifts so drivers can start version {nextVersion}. Nothing is extended automatically.
    </p>}
    <p className="small" aria-live="polite">{moving} {moving === 1 ? "child moves" : "children move"} · {removing} removed from the route</p>
    <button type="button" className="btn btn-primary" disabled={locked || why !== null} onClick={approve}>Approve with these stop changes</button>
    {why && <p className="muted small">{why}</p>}
  </div>;
}

function StopChoice({ stop, plan, value, changed, disabled, onChange }: {
  stop: MigrationStopPlan; plan: Plan; value: Choice; changed: boolean; disabled: boolean; onChange: (value: Choice) => void;
}) {
  const suggested = stop.suggestedSequence === null ? null : plan.newStops.find((s) => s.sequence === stop.suggestedSequence);
  return <article className="card stack" style={{ gap: "var(--space-xs)" }}>
    <strong>{stop.sequence + 1}. {stop.label}</strong>
    <p className="small flush">{stop.students.map((s) => s.studentDisplayName).join(", ")}</p>
    {changed && <p className="small flush" role="status">The children at this stop changed. Choose again.</p>}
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
