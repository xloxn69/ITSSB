import type { MyEnrollmentRequestsResult, MyGuardianLinkRequestsResult } from "@itssb/contracts";
import type { FamilySource } from "./familySource";
import { useFamilyTrackingForeground } from "./FamilyTrackingVisibility";
import { useFamilyQuery } from "./useFamilyQuery";

export function FamilyFirstUse({ source }: { source: FamilySource }) {
  return useFamilyTrackingForeground() ? <VisibleFamilyFirstUse source={source} /> : null;
}

function VisibleFamilyFirstUse({ source }: { source: FamilySource }) {
  const routes = useFamilyQuery<MyEnrollmentRequestsResult>(source, "enrollment:myRequests", {});
  const links = useFamilyQuery<MyGuardianLinkRequestsResult>(source, "guardianLinks:myRequests", {});
  const loading = routes.kind === "loading" || links.kind === "loading";
  const failed = routes.kind === "failed" || links.kind === "failed";
  const confirmed = routes.kind === "ready" && routes.value.status === "ready"
    && links.kind === "ready" && links.value.status === "ready";
  const pending = [
    ...(routes.kind === "ready" && routes.value.status === "ready" ? routes.value.requests
      .filter(request => request.status === "pending").map(request => ({
        key: `route:${request.enrollmentRequestId}`, label: `${request.studentName} · ${request.routeLabel}`, at: request.submittedAtMs,
      })) : []),
    ...(links.kind === "ready" && links.value.status === "ready" ? links.value.requests
      .filter(request => request.status === "pending").map(request => ({
        key: `guardian:${request.linkRequestId}`, label: request.studentDisplayName ?? "Guardian link request", at: request.submittedAtMs,
      })) : []),
  ].sort((a, b) => b.at - a.at);
  return <section className="card stack" aria-labelledby="family-setup" aria-busy={loading}>
    <h1 id="family-setup">{pending.length > 0 ? "Waiting for the school" : "Set up bus access"}</h1>
    <p>Your school must approve access for this account before you can see a bus.</p>
    {pending.length > 0 && <div className="stack-sm">
      <p>These requests are waiting for school review:</p>
      <ul>{pending.slice(0, 3).map(request => <li key={request.key}>{request.label}</li>)}</ul>
      <a className="btn btn-primary" href="#/requests">View my requests</a>
    </div>}
    {loading && !failed && <p className="muted small" role="status">Checking your requests…</p>}
    {failed && <div className="stack-sm">
      <p className="muted small" role="status">Couldn't check all your requests. Retrying won't send a new request.</p>
      <button type="button" className="btn" onClick={() => { routes.retry(); links.retry(); }}>Retry request check</button>
    </div>}
    {!loading && !failed && !confirmed && <p className="muted small">Request status isn't available for this account.</p>}
    <div className="stack-sm">
      <a className="btn" href="#/join">I have a route code</a>
      <p className="muted small">Start a request for a student to join a route.</p>
      <a className="btn" href="#/link">I have a guardian code</a>
      <p className="muted small">Link your account to a child who is already enrolled.</p>
      {pending.length === 0 && <a className="btn" href="#/requests">I already requested access</a>}
    </div>
    <a className="small" href="#/join-staff">Have a staff invitation code?</a>
  </section>;
}
