import { MAX_REASON_LENGTH } from "@itssb/contracts";
import type {
  DeviceSummary,
  DriverGrantSummary,
  DriverSummary,
  GrantableRouteVersion,
  ListDriverGrantsResult,
  DiagnosticsResult,
  ListMaintenanceResult,
  DraftDetail,
  GetDraftResult,
  ListDevicesResult,
  ListDraftsResult,
  ListDriversResult,
  ListRoutesResult,
} from "@itssb/contracts";
import { useEffect, useState } from "react";
import { DriverShiftApproval } from "./DriverShiftApproval";
import { CalendarPage } from "./CalendarPage";
import { DraftReviewMap } from "./DraftReviewMap";
import { AttendancePage, AuditPage, EnrollmentPage, GuardianLinksPage, InvitationsPage, RunAttendancePage, StudentPage, StudentsPage } from "./EnrollmentPages";
import {
  approvalBlocker,
  contactStatus,
  DIRECTION_LABEL,
  dateTime,
  deviceMetricFacts,
  driversFileEntry,
  maintenanceWindow,
  notificationJobFacts,
  runActionsAvailable,
  staffReportText,
  sweepSummary,
} from "./format";
import {
  type CredentialOutcome,
  credentialOutcome,
  type GrantOutcome,
  grantOutcome,
  type StaffActionName,
  type StaffArgs,
  type StaffSource,
} from "./source";
import type { StudentRecordCommands } from "./studentRecordCommand";
import { RevisionApproval, type MigrationApproval } from "./RouteMigrationReview";
import { RunActions } from "./RunActions";
import { type StartShift, tripShiftNote } from "./tripShift";
import { StaffNavigation } from "./StaffNavigation";
import { StaffOverview } from "./StaffOverview";
import { Inventory } from "./Inventory";
import { StaffTeamPage } from "./StaffTeamPage";
import { Empty, Loaded, Outcome, type Ready, useMutation, useNow, useStaffConnected, useStaffQuery } from "./ui";

/** Staff console (docs/12 §3–4). The server checks the staff role on every call. */
export function StaffApp({ source, commands }: { source: StaffSource; commands?: StudentRecordCommands }) {
  const [localCommands] = useState<StudentRecordCommands>(() => new Map());
  const studentCommands = commands ?? localCommands;
  const route = useHashRoute();
  const parts = route.split("/").filter(Boolean); // ["staff", page, id?]
  const page = parts[1] ?? "overview";
  return (
    <StaffNavigation page={page}>
      {page === "overview" && <StaffOverview source={source} />}
      {page === "routes" && <RoutesPage source={source} />}
      {page === "review" && !parts[2] && <ReviewQueuePage source={source} />}
      {page === "review" && parts[2] && <DraftPage key={parts[2]} source={source} draftId={parts[2]} />}
      {page === "devices" && <DevicesPage source={source} />}
      {page === "calendar" && <CalendarPage source={source} />}
      {page === "drivers" && <DriversPage source={source} />}
      {page === "team" && <StaffTeamPage source={source} />}
      {page === "diagnostics" && <DiagnosticsPage source={source} />}
      {page === "enrollment" && <EnrollmentPage source={source} />}
      {page === "guardians" && <GuardianLinksPage source={source} />}
      {page === "invitations" && <InvitationsPage source={source} />}
      {page === "students" && !parts[2] && <StudentsPage source={source} commands={studentCommands} />}
      {page === "students" && parts[2] && <StudentPage key={parts[2]} source={source} commands={studentCommands} studentId={parts[2]} />}
      {page === "attendance" && !parts[2] && <AttendancePage source={source} />}
      {page === "attendance" && parts[2] && <RunAttendancePage source={source} runId={parts[2]} />}
      {page === "audit" && <AuditPage key={route} source={source} resourceType={parts[2]} resourceId={parts[3]} />}
    </StaffNavigation>
  );
}

function useHashRoute(): string {
  const [hash, setHash] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const onChange = () => setHash(location.hash.slice(1));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

// MARK: Routes

function RoutesPage({ source }: { source: StaffSource }) {
  const { state } = useStaffQuery<Ready<ListRoutesResult>>(source, "routes:list");
  return (
    <section className="card stack">
      <h1>Routes</h1>
      <p className="muted small">The approved version is the one a new run uses. Approved versions never change.</p>
      <Loaded state={state}>
        {({ routes }) =>
          routes.length === 0 ? (
            <Empty text="No approved routes yet. Approve a recorded draft in Route review." />
          ) : (
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Direction</th>
                  <th>Approved version</th>
                  <th>Approved</th>
                  <th>Stops</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((r) => (
                  <tr key={r.routeId}>
                    <td data-label="Route">{r.label}</td>
                    <td data-label="Direction">{DIRECTION_LABEL[r.direction]}</td>
                    <td data-label="Approved version">
                      {r.currentVersion ? `v${r.currentVersion.versionNumber ?? "?"}` : "None yet"}
                    </td>
                    <td data-label="Approved">
                      {r.currentVersion
                        ? `${dateTime(r.currentVersion.approvedAtMs)}${r.currentVersion.approvedByName ? ` by ${r.currentVersion.approvedByName}` : ""}`
                        : "—"}
                    </td>
                    <td data-label="Stops">{r.currentVersion?.stopCount ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Loaded>
    </section>
  );
}

// MARK: Review

const STATUS_LABEL = { submitted: "Waiting for review", approved: "Approved", rejected: "Rejected" } as const;

function ReviewQueuePage({ source }: { source: StaffSource }) {
  const { state } = useStaffQuery<Ready<ListDraftsResult>>(source, "routes:listDrafts");
  return (
    <section className="card stack">
      <h1>Route review</h1>
      <p className="muted small">Drivers record routes on the bus. Each draft stays private until you approve it.</p>
      <Loaded state={state}>
        {({ drafts }) =>
          drafts.length === 0 ? (
            <Empty text="No recorded drafts. They appear here when a driver submits one." />
          ) : (
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Draft</th>
                  <th>Status</th>
                  <th>Kind</th>
                  <th>Submitted</th>
                  <th>Stops</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d) => (
                  <tr key={d.draftId}>
                    <td data-label="Draft">
                      <a href={`#/staff/review/${encodeURIComponent(d.draftId)}`}>{d.label}</a>
                      <div className="muted small">{DIRECTION_LABEL[d.direction]}</div>
                    </td>
                    <td data-label="Status">
                      <span className="badge">{STATUS_LABEL[d.status]}</span>
                      {d.decisionReason && <div className="muted small">{d.decisionReason}</div>}
                    </td>
                    <td data-label="Kind">{d.routeId ? "Revision" : "New route"}</td>
                    <td data-label="Submitted">{dateTime(d.submittedAtMs)}</td>
                    <td data-label="Stops">{d.stopCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Loaded>
    </section>
  );
}

function DraftPage({ source, draftId }: { source: StaffSource; draftId: string }) {
  const { state } = useStaffQuery<Ready<GetDraftResult>>(source, "routes:getDraft", { draftId });
  return (
    <div className="stack">
      <a href="#/staff/review" className="small">
        ← Route review
      </a>
      <Loaded state={state}>{({ draft }) => <DraftReview key={draft.draftId} source={source} draft={draft} />}</Loaded>
    </div>
  );
}

function DraftReview({ source, draft }: { source: StaffSource; draft: DraftDetail }) {
  const { busy, outcome, run } = useMutation(source);
  const [reason, setReason] = useState("");
  const [approvalReason, setApprovalReason] = useState("");
  const [decision, setDecision] = useState<{
    name: "routes:approveDraft" | "routes:rejectDraft" | "routeMigrations:approveRevision";
    args: StaffArgs;
    message: string;
  } | null>(null);
  const uncertain = outcome?.kind === "failed";
  const locked = busy || uncertain;
  const needsApprovalReason = draft.checks.some(check => check.severity === "warning");
  const send = (choice: NonNullable<typeof decision>) => {
    setDecision(choice);
    void run(choice.name, choice.args, choice.message);
  };
  const approveMigration: MigrationApproval = (args, message) => {
    if (!locked) send({ name: "routeMigrations:approveRevision", args, message });
  };
  const blocker = approvalBlocker(draft);
  const approve = () => {
    const message = `Approve "${draft.label}"? It becomes the version new runs use. Runs already under way keep their version.`;
    if (window.confirm(message)) send({ name: "routes:approveDraft", args: { draftId: draft.draftId, ...(approvalReason.trim() ? { reason: approvalReason.trim() } : {}) }, message: "Approved. New runs now use this version." });
  };
  const reject = () => send({ name: "routes:rejectDraft", args: { draftId: draft.draftId, reason }, message: "Rejected. The reason is saved." });
  const plainApproval = <>
    <label>
      Reason for approving{needsApprovalReason ? " (required for warnings)" : " (optional)"}
      <textarea rows={3} value={approvalReason} disabled={locked} onChange={e => setApprovalReason(e.target.value)} maxLength={MAX_REASON_LENGTH} />
    </label>
    {needsApprovalReason && <p className="muted small">Locate the warning and explain why the proposed road or stop is acceptable. A missing GPS stretch remains unknown after approval.</p>}
    <button type="button" className="btn btn-primary" disabled={locked || blocker !== null || (needsApprovalReason && !approvalReason.trim())} onClick={approve}>
      Approve this route
    </button>
    {blocker && <p className="muted small">{blocker}</p>}
  </>;
  return (
    <>
      <header className="stack" style={{ gap: "var(--space-xs)" }}>
        <h1>{draft.label}</h1>
        <p className="muted">
          {DIRECTION_LABEL[draft.direction]} · {draft.routeId ? "Revision of an approved route" : "New route"} ·{" "}
          {STATUS_LABEL[draft.status]}
        </p>
      </header>
      <div className="track-grid">
        <DraftReviewMap draft={draft} />
        <div className="stack">
          <section className="card stack" aria-labelledby="checks">
            <h2 id="checks">Checks</h2>
            {draft.checks.length === 0 ? (
              <p className="muted">No problems found in the recording.</p>
            ) : (
              <ul className="stack" style={{ margin: 0, paddingLeft: 0, listStyle: "none", gap: "var(--space-sm)" }}>
                {draft.checks.map((c) => (
                  <li key={`${c.code}-${c.message}`} className="status">
                    <span className={`dot tone-${c.severity === "blocking" ? "stale" : "aging"}`} aria-hidden />
                    <span>
                      <strong>{c.severity === "blocking" ? "Must fix: " : "Check: "}</strong>
                      {c.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {draft.pointCount} recorded points · submitted {dateTime(draft.submittedAtMs)}
            </p>
          </section>
          {draft.status === "submitted" ? (
            <section className="card stack" aria-labelledby="decision">
              <h2 id="decision">Decision</h2>
              {/* A revision of a route with enrolled children needs a stop decision for them (docs/08 §11). */}
              {draft.routeId ? <RevisionApproval source={source} draft={draft} blocker={blocker}
                plain={plainApproval} locked={locked} onApprove={approveMigration} /> : plainApproval}
              <label>
                Reason for rejecting
                <textarea rows={2} value={reason} disabled={locked} onChange={(e) => setReason(e.target.value)} maxLength={500} />
              </label>
              <button type="button" className="btn" disabled={locked || !reason.trim()} onClick={reject}>
                Reject with this reason
              </button>
              <Outcome outcome={outcome} />
              {uncertain && decision && <>
                {decision.name === "routeMigrations:approveRevision" && <p className="muted small">
                  Retry sends the original stop choices and reasons, even if the enrollment list has changed.
                </p>}
                <button type="button" className="btn" disabled={busy} onClick={() => send(decision)}>Retry the same decision</button>
              </>}
            </section>
          ) : (
            <section className="card stack">
              <h2>Decision</h2>
              <p>
                {STATUS_LABEL[draft.status]}
                {draft.reviewerName && ` by ${draft.reviewerName}`} · {dateTime(draft.reviewedAtMs)}
              </p>
              {draft.decisionReason && <p className="muted">{draft.decisionReason}</p>}
              <Outcome outcome={outcome} />
            </section>
          )}
        </div>
      </div>
    </>
  );
}

/** Runs a credential action; the issued secret lives only in this component's state. */
function useCredentialAction(source: StaffSource) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CredentialOutcome | null>(null);
  async function run(name: StaffActionName, args: Record<string, string>) {
    setBusy(true);
    setResult(null);
    try {
      setResult(credentialOutcome(await source.act(name, args)));
    } catch {
      setResult({ kind: "failed", message: "No answer from the server. Reload to see whether a credential was issued." });
    } finally {
      setBusy(false);
    }
  }
  return { busy, result, run, clear: () => setResult(null) };
}

/**
 * The one time a device secret is visible. It is not stored anywhere in the
 * browser; dismissing the panel discards it.
 */
function SecretPanel({ label, secret, onDone }: { label: string; secret: string; onDone: () => void }) {
  return (
    <div className="card stack secret-panel" role="alert" style={{ gap: "var(--space-sm)" }}>
      <h3>New credential for {label}</h3>
      <p className="small">
        Shown once. Put it in the Pi&apos;s <code>/etc/itssb/device.env</code> as <code>ITSSB_DEVICE_TOKEN</code>, then
        restart the device service. Don&apos;t paste it into chat, email, or a screenshot.
      </p>
      <input className="secret" readOnly value={secret} aria-label="Device credential" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn" onClick={onDone} style={{ alignSelf: "flex-start" }}>
        I&apos;ve installed it, hide it
      </button>
    </div>
  );
}

function CredentialResult({ result, label, onDone }: { result: CredentialOutcome | null; label: string; onDone: () => void }) {
  if (!result) return null;
  if (result.kind === "issued") return <SecretPanel label={label} secret={result.deviceSecret} onDone={onDone} />;
  return <Outcome outcome={result} />;
}

function AddDevice({ source }: { source: StaffSource }) {
  const [label, setLabel] = useState("");
  const [busLabel, setBusLabel] = useState("");
  const [issuedFor, setIssuedFor] = useState("");
  const { busy, result, run, clear } = useCredentialAction(source);
  return (
    <details className="card stack add-device" style={{ gap: "var(--space-sm)" }}>
      <summary>
        <strong>Add a device</strong>
      </summary>
      <p className="muted small">Each Pi gets its own credential. Never copy one SD card image to two buses.</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          setIssuedFor(label.trim());
          void run("fleet:provisionDevice", { label, busLabel });
        }}
      >
        <label style={{ flex: "1 1 12rem" }}>
          Device name
          <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Pi in Bus 9" />
        </label>
        <label style={{ flex: "1 1 8rem" }}>
          Bus name families see (optional)
          <input value={busLabel} maxLength={40} onChange={(e) => setBusLabel(e.target.value)} placeholder="Bus 9" />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy} style={{ alignSelf: "flex-end" }}>
          Add device
        </button>
      </form>
      <CredentialResult
        result={result}
        label={issuedFor}
        onDone={() => {
          clear();
          setLabel("");
          setBusLabel("");
        }}
      />
    </details>
  );
}

// MARK: Devices

function DevicesPage({ source }: { source: StaffSource }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<ListDevicesResult>>(source, "fleet:listDevices");
  const now = useNow();
  return (
    <section className="card stack">
      <h1>Buses &amp; devices</h1>
      <p className="muted small">A device that stops reporting is shown as not reporting, never as a moving bus.</p>
      {state.kind === "ready" && <AddDevice source={source} />}
      <Loaded state={state}>
        {({ devices, serverNowMs }) =>
          devices.length === 0 ? (
            <Empty text="No devices are enrolled yet." />
          ) : (
            <div className="stack">
              <MaintenanceSection source={source} devices={devices} />
              <p className="muted small">Search this snapshot by device, bus or route. The server returns at most 500 devices; additional devices may exist.</p>
              <Inventory label="Devices" filters={[
                { value: "running", label: "Active run" }, { value: "unavailable", label: "Not reporting" },
                { value: "revoked", label: "Revoked" },
              ]} items={devices.map(d => {
                const contact = contactStatus(d.lastContactAtMs, serverNowMs, receivedAtWallMs, now, d.revoked);
                return {
                  id: d.deviceId, label: [d.label, d.busLabel].filter(Boolean).join(" · "),
                  summary: `${contact.text} · ${d.activeRun?.routeLabel ?? (d.activeRun ? "Unknown route" : "No active run")}`,
                  search: `${d.deviceId} ${d.activeRun?.routeLabel ?? ""}`,
                  groups: [d.revoked ? "revoked" : "", !d.revoked && (contact.tone === "stale" || contact.tone === "unknown") ? "unavailable" : "", d.activeRun ? "running" : ""],
                  detail: <DeviceRow source={source} device={d}
                    spares={devices.filter(x => !x.revoked && !x.activeRun && x.deviceId !== d.deviceId)}
                    serverNowMs={serverNowMs} receivedAtWallMs={receivedAtWallMs} />,
                };
              })} />
            </div>
          )
        }
      </Loaded>
    </section>
  );
}

/** The driver shift behind an active trip: whether the bus or only the office can end it. */
function TripShift({ shift, nowMs, connected }: { shift: StartShift; nowMs: number; connected: boolean }) {
  const note = tripShiftNote(shift, nowMs, connected);
  if (note.tone === null) return <p className="muted small">{note.text}</p>;
  return (
    <p className="status small">
      <span className={`dot tone-${note.tone}`} aria-hidden />
      <span>{note.text}</span>
    </p>
  );
}

function DeviceRow({
  source,
  device,
  spares,
  serverNowMs,
  receivedAtWallMs,
}: {
  source: StaffSource;
  device: DeviceSummary;
  spares: DeviceSummary[];
  serverNowMs: number;
  receivedAtWallMs: number;
}) {
  const now = useNow();
  const connected = useStaffConnected(source);
  const contact = contactStatus(device.lastContactAtMs, serverNowMs, receivedAtWallMs, now, device.revoked);
  const [label, setLabel] = useState(device.busLabel ?? "");
  const { busy, outcome, run } = useMutation(source);
  const credential = useCredentialAction(source);
  const revoke = () => {
    if (
      window.confirm(
        `Revoke "${device.label}"? Its reports are rejected from now on. A revoked device can't be restored: provision a new one.`,
      )
    ) {
      void run("fleet:revokeDevice", { deviceId: device.deviceId }, "Revoked.");
    }
  };
  const rotate = () => {
    if (
      window.confirm(
        `Replace the credential for "${device.label}"? The current one stops working now. The Pi keeps recording and its uploads wait until you install the new credential.`,
      )
    ) {
      void credential.run("fleet:rotateDeviceCredential", { deviceId: device.deviceId });
    }
  };
  return (
    <article className="card stack" style={{ gap: "var(--space-sm)" }}>
      <div className="row spread">
        <h2>
          {device.label}
          {device.busLabel && <span className="muted"> · {device.busLabel}</span>}
        </h2>
        {device.revoked && <span className="badge">Revoked</span>}
      </div>
      <p className="status">
        <span className={`dot tone-${contact.tone}`} aria-hidden />
        <span>{contact.text}</span>
      </p>
      <p className="muted small">
        {device.activeRun
          ? `Active run: ${device.activeRun.routeLabel ?? "unknown route"}, started ${dateTime(device.activeRun.startedAtMs)}`
          : "No active run"}
      </p>
      {device.activeRun?.startShift && (
        <TripShift shift={device.activeRun.startShift} nowMs={serverNowMs + (now - receivedAtWallMs)} connected={connected} />
      )}
      {device.activeRun && runActionsAvailable(device) && (
        <RunActions key={device.activeRun.runId} source={source} runId={device.activeRun.runId} spares={spares}
          serverNowMs={serverNowMs} receivedAtWallMs={receivedAtWallMs} wallNowMs={now} />
      )}
      {!device.revoked && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void run("fleet:setBusLabel", { deviceId: device.deviceId, busLabel: label }, "Bus name saved.");
          }}
        >
          <label style={{ flex: "1 1 12rem" }}>
            Bus name families see
            <input value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} placeholder="Bus 12" />
          </label>
          <button type="submit" className="btn" disabled={busy} style={{ alignSelf: "flex-end" }}>
            Save name
          </button>
          <button type="button" className="btn" disabled={busy || credential.busy} onClick={rotate} style={{ alignSelf: "flex-end" }}>
            Replace credential
          </button>
          <button type="button" className="btn" disabled={busy} onClick={revoke} style={{ alignSelf: "flex-end" }}>
            Revoke device
          </button>
        </form>
      )}
      <Outcome outcome={outcome} />
      <CredentialResult result={credential.result} label={device.label} onDone={credential.clear} />
    </article>
  );
}

// MARK: Drivers (docs/12 §3)

const GRANT_HOURS = ["4", "8", "12", "16"] as const;

function DriversPage({ source }: { source: StaffSource }) {
  const { state } = useStaffQuery<Ready<ListDriversResult>>(source, "fleet:listDrivers");
  const grants = useStaffQuery<Ready<ListDriverGrantsResult>>(source, "driverGrants:listForStaff");
  const devices = useStaffQuery<Ready<ListDevicesResult>>(source, "fleet:listDevices");
  return (
    <section className="card stack">
      <h1>Drivers</h1>
      <p className="muted small">
        Drivers unlock the bus screen with a PIN. Driving permission comes from a driver grant: one driver, one bus, chosen
        routes, for one school day at most.
      </p>
      {state.kind === "ready" && <AddDriver source={source} />}
      <Loaded state={state}>
        {({ drivers }) =>
          drivers.length === 0 ? (
            <Empty text="No drivers yet. Add one above." />
          ) : (
            <Loaded state={grants.state}>
              {(g) => (
                <div className="stack">
                  <p className="muted small">Search this snapshot by driver, bus or route. Each server list is capped at 500 records. Missing grants here do not establish complete grant history or current permission on a bus.</p>
                  <Inventory label="Drivers" filters={[
                    { value: "listed", label: "With listed grants" }, { value: "none", label: "Without listed grants" },
                  ]} items={drivers.map(d => {
                    const listed = g.grants.filter(x => x.driverUserId === d.userId);
                    return {
                      id: d.userId, label: d.displayName,
                      summary: listed.length ? listed.map(x => x.finishingTrip
                        ? `${x.deviceLabel} · shift ended, can still end its trip until ${dateTime(x.finishingTrip.endableUntilMs)}`
                        : `${x.deviceLabel} · until ${dateTime(x.expiresAtMs)}`).join("; ") : "No current grant in this snapshot",
                      search: `${d.userId} ${listed.flatMap(x => [
                        ...x.routeVersions.map(r => r.label),
                        devices.state.kind === "ready" ? devices.state.value.devices.find(device => device.deviceId === x.deviceId)?.busLabel ?? "" : "",
                      ]).join(" ")}`,
                      groups: [listed.length ? "listed" : "none"],
                      detail: <DriverRow source={source} driver={d} grants={listed} routeVersions={g.routeVersions}
                        devices={devices.state.kind === "ready" ? devices.state.value.devices.filter(x => !x.revoked) : []} />,
                    };
                  })} />
                </div>
              )}
            </Loaded>
          )
        }
      </Loaded>
    </section>
  );
}

function AddDriver({ source }: { source: StaffSource }) {
  const [name, setName] = useState("");
  const { busy, outcome, run } = useMutation(source);
  return (
    <details className="card stack add-driver" style={{ gap: "var(--space-sm)" }}>
      <summary>
        <strong>Add a driver</strong>
      </summary>
      <p className="muted small">Drivers don&apos;t need an app account. Set their PIN on the bus when you install a grant.</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void run("fleet:addDriver", { displayName: name }, "Driver added. Issue a grant to let them drive.");
        }}
      >
        <label style={{ flex: "1 1 12rem" }}>
          Name
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Dana Driver" />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy} style={{ alignSelf: "flex-end" }}>
          Add driver
        </button>
      </form>
      <Outcome outcome={outcome} />
    </details>
  );
}

function DriverRow({
  source,
  driver,
  grants,
  routeVersions,
  devices,
}: {
  source: StaffSource;
  driver: DriverSummary;
  grants: DriverGrantSummary[];
  routeVersions: GrantableRouteVersion[];
  devices: DeviceSummary[];
}) {
  const revoke = useMutation(source);
  return (
    <article className="card stack driver" style={{ gap: "var(--space-sm)" }}>
      <h2>{driver.displayName}</h2>
      {grants.length === 0 ? (
        <p className="muted small">No current grant was returned in this snapshot. Check driving access before departure.</p>
      ) : (
        <ul className="stack" style={{ gap: "var(--space-sm)", margin: 0, paddingLeft: "var(--space-lg)" }}>
          {grants.map((g) => (
            <li key={g.grantId}>
              <strong>{g.deviceLabel}</strong>: {g.routeVersions.map((r) => r.label).join(", ")}
              <span className="muted small">
                {" "}
                · {g.finishingTrip ? "shift ended" : "until"} {dateTime(g.expiresAtMs)}
                {g.issuedByName ? ` · issued by ${g.issuedByName}` : ""}
              </span>{" "}
              {g.finishingTrip ? (
                <span className="small" style={{ display: "block" }}>
                  Can still end its active trip{g.finishingTrip.routeLabel ? ` on ${g.finishingTrip.routeLabel}` : ""} until{" "}
                  {dateTime(g.finishingTrip.endableUntilMs)}. Revoke the grant to stop that.
                </span>
              ) : null}
              <button
                type="button"
                className="btn"
                disabled={revoke.busy}
                onClick={() => {
                  if (
                    window.confirm(
                      g.finishingTrip
                        ? `Revoke ${driver.displayName}'s grant on ${g.deviceLabel}? Its shift has ended; revoking also stops it from ending its active trip. The office can then end that trip only by cancelling it under Buses & devices.`
                        : `Revoke ${driver.displayName}'s grant on ${g.deviceLabel}? It stops working now. An offline bus learns this when it reconnects; its original expiry still applies. Saved telemetry continues to upload. Cancel an active run under Buses & devices.`,
                    )
                  ) {
                    void revoke.run("driverGrants:revokeForStaff", { grantId: g.grantId }, "Grant revoked.");
                  }
                }}
              >
                Revoke grant
              </button>
            </li>
          ))}
        </ul>
      )}
      <Outcome outcome={revoke.outcome} />
      <DriverShiftApproval source={source} driver={driver} devices={devices} routeVersions={routeVersions} />
      <IssueGrant source={source} driver={driver} routeVersions={routeVersions} devices={devices} />
    </article>
  );
}

function IssueGrant({
  source,
  driver,
  routeVersions,
  devices,
}: {
  source: StaffSource;
  driver: DriverSummary;
  routeVersions: GrantableRouteVersion[];
  devices: DeviceSummary[];
}) {
  const [deviceId, setDeviceId] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [hours, setHours] = useState<string>("12");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GrantOutcome | null>(null);
  async function issue() {
    setBusy(true);
    setResult(null);
    try {
      setResult(
        grantOutcome(
          await source.act("driverGrants:issueForDriver", {
            driverUserId: driver.userId,
            deviceId,
            routeVersionIds: chosen,
            ttlMs: Number(hours) * 60 * 60 * 1000,
          }),
        ),
      );
    } catch {
      setResult({ kind: "failed", message: "No answer from the server. Reload to see whether a grant was issued." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="issue-grant">
      <summary>Technical provisioning (legacy driver file)</summary>
      <form
        className="stack"
        style={{ gap: "var(--space-sm)", paddingTop: "var(--space-sm)" }}
        onSubmit={(e) => {
          e.preventDefault();
          void issue();
        }}
      >
        <div className="row">
          <label style={{ flex: "1 1 10rem" }}>
            Bus device
            <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              <option value="">Choose a device</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                  {d.busLabel ? ` (${d.busLabel})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label style={{ flex: "0 1 8rem" }}>
            Valid for
            <select value={hours} onChange={(e) => setHours(e.target.value)}>
              {GRANT_HOURS.map((h) => (
                <option key={h} value={h}>
                  {h} hours
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset className="stack flush" style={{ border: "none", padding: 0, gap: "var(--space-xs)" }}>
          <legend>Routes this driver may run</legend>
          {routeVersions.length === 0 ? (
            <p className="muted small">No approved routes yet. Approve one in Route review.</p>
          ) : (
            routeVersions.map((r) => (
              <label key={r.routeVersionId} className="choice">
                <input
                  type="checkbox"
                  checked={chosen.includes(r.routeVersionId)}
                  onChange={(e) =>
                    setChosen((c) => (e.target.checked ? [...c, r.routeVersionId] : c.filter((x) => x !== r.routeVersionId)))
                  }
                />
                <span>
                  {r.label}
                  {r.versionNumber !== null && <span className="muted small"> v{r.versionNumber}</span>}
                </span>
              </label>
            ))
          )}
        </fieldset>
        <button type="submit" className="btn btn-primary" disabled={busy || !deviceId || chosen.length === 0} style={{ alignSelf: "flex-start" }}>
          Issue grant
        </button>
      </form>
      {result?.kind === "issued" ? (
        <GrantPanel issued={result} onDone={() => setResult(null)} />
      ) : (
        <Outcome outcome={result} />
      )}
    </details>
  );
}

/**
 * The one time a grant is visible. It is not stored anywhere in the browser;
 * dismissing the panel discards it.
 */
function GrantPanel({ issued, onDone }: { issued: Extract<GrantOutcome, { kind: "issued" }>; onDone: () => void }) {
  return (
    <div className="card stack secret-panel" role="alert" style={{ gap: "var(--space-sm)" }}>
      <h3>New grant for {issued.driverName}</h3>
      <p className="small">
        Shown once. Valid until {dateTime(issued.expiresAtMs)}. On the Pi, make the PIN hash with <code>hash-pin</code>,
        then put this entry inside <code>{'{"drivers": [ ... ]}'}</code> in <code>/etc/itssb/drivers.json</code>, replacing
        any older entry for this driver, and restart the device service. Don&apos;t paste it into chat, email, or a
        screenshot.
      </p>
      <textarea
        className="secret"
        readOnly
        rows={9}
        value={driversFileEntry(issued)}
        aria-label="Drivers file entry"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button type="button" className="btn" onClick={onDone} style={{ alignSelf: "flex-start" }}>
        I&apos;ve installed it, hide it
      </button>
    </div>
  );
}

// MARK: Diagnostics

const RUN_STATE_LABEL = { scheduled: "Scheduled", active: "Active", completed: "Completed", cancelled: "Cancelled" } as const;

/** Limited support view (docs/12 §11): IDs, ages and versions only. */
function DiagnosticsPage({ source }: { source: StaffSource }) {
  const { state, receivedAtWallMs } = useStaffQuery<Ready<DiagnosticsResult>>(source, "fleet:diagnostics");
  const now = useNow();
  return (
    <section className="card stack">
      <h1>Diagnostics</h1>
      <p className="muted small">
        Run IDs, contact ages, versions and device measurements for support. No positions, addresses or credentials are shown here.
      </p>
      <Loaded state={state}>
        {({ deployment, retention, devices, notifications, serverNowMs }) => (
          <div className="stack">
            <dl className="facts">
              <dt>Backend release</dt>
              <dd>{deployment.release ?? "Not recorded on this deployment"}</dd>
              <dt>Environment</dt>
              <dd>{deployment.environment ?? "Not recorded"}</dd>
              <dt>Contract version</dt>
              <dd>{deployment.contractSchemaVersion}</dd>
              <dt>Raw GPS kept</dt>
              <dd>{retention.rawGpsDays} days after a run ends</dd>
              <dt>Last cleanup</dt>
              <dd>
                {retention.lastSweepAtMs === null
                  ? "Nothing deleted yet"
                  : `${dateTime(retention.lastSweepAtMs)}: ${sweepSummary(retention.lastSweepDeleted) ?? "details unreadable"}`}
              </dd>
            </dl>
            <h2>Notifications</h2>
            <dl className="facts">
              {notificationJobFacts(notifications, serverNowMs, receivedAtWallMs, now).flatMap(([k, v]) => [
                <dt key={`${k}-k`}>{k}</dt>,
                <dd key={`${k}-v`}>{v}</dd>,
              ])}
            </dl>
            {devices.length === 0 ? (
              <Empty text="No devices are enrolled yet." />
            ) : (
              <Inventory label="Diagnostic devices" items={devices.map((d) => {
                  const contact = contactStatus(d.lastContactAtMs, serverNowMs, receivedAtWallMs, now, d.revoked);
                  return { id: d.deviceId, label: [d.label, d.busLabel].filter(Boolean).join(" · "),
                    summary: contact.text,
                    search: `${d.deviceId} ${d.softwareVersion ?? ""} ${d.activeRunId ?? ""} ${d.lastRun?.runId ?? ""}`,
                    detail: <article className="card stack" style={{ gap: "var(--space-sm)" }}>
                      <h2>
                        {d.label}
                        {d.busLabel && <span className="muted"> · {d.busLabel}</span>}
                      </h2>
                      <p className="status">
                        <span className={`dot tone-${contact.tone}`} aria-hidden />
                        <span>{contact.text}</span>
                      </p>
                      <dl className="facts small">
                        <dt>Device ID</dt>
                        <dd className="mono">{d.deviceId}</dd>
                        <dt>Software</dt>
                        <dd>{d.softwareVersion ? `v${d.softwareVersion}` : "Not reported"}</dd>
                        <dt>Waiting to upload</dt>
                        <dd>
                          {d.pendingCount === null
                            ? "Not reported"
                            : d.pendingCount === 0
                              ? "Nothing"
                              : `${d.pendingCount}, oldest captured ${dateTime(d.oldestPendingCapturedAtMs)}`}
                        </dd>
                        <dt>Active run</dt>
                        <dd className="mono">{d.activeRunId ?? "None"}</dd>
                        <dt>Most recent run</dt>
                        <dd>
                          {d.lastRun ? (
                            <>
                              {RUN_STATE_LABEL[d.lastRun.state]}
                              {d.lastRun.endedAtMs !== null && `, ended ${dateTime(d.lastRun.endedAtMs)}`}
                              <div className="muted mono">{d.lastRun.runId}</div>
                            </>
                          ) : (
                            "No runs"
                          )}
                        </dd>
                        {deviceMetricFacts(d.metrics, serverNowMs, receivedAtWallMs, now, d.softwareVersion !== null).flatMap(([k, v]) => [
                          <dt key={`${k}-k`}>{k}</dt>,
                          <dd key={`${k}-v`}>{v}</dd>,
                        ])}
                        {d.lastRunReport && (
                          <>
                            <dt>Latest driver report</dt>
                            <dd>{staffReportText(d.lastRunReport)}</dd>
                          </>
                        )}
                      </dl>
                    </article>,
                  };
                })} />
            )}
            <p className="muted small">
              This snapshot includes at most 500 devices; additional devices may exist.
              Software, upload queue and measurements come from each device&apos;s latest heartbeat; read them with
              their age. Upload retries count since the device software last started.
            </p>
          </div>
        )}
      </Loaded>
    </section>
  );
}

// MARK: Maintenance windows (docs/14 §5)

function MaintenanceSection({ source, devices }: { source: StaffSource; devices: DeviceSummary[] }) {
  const { state } = useStaffQuery<Ready<ListMaintenanceResult>>(source, "fleet:listMaintenance");
  const usable = devices.filter((d) => !d.revoked);
  const [deviceId, setDeviceId] = useState("");
  const [start, setStart] = useState("");
  const [hours, setHours] = useState("2");
  const [reason, setReason] = useState("");
  const { busy, outcome, run } = useMutation(source);
  const window_ = maintenanceWindow(start, Number(hours));
  return (
    <details className="card stack maintenance">
      <summary>
        <strong>Maintenance windows</strong>
      </summary>
      <p className="muted small">
        When a bus&apos;s software may be updated. The Pi&apos;s update tool still refuses to switch during an active run.
      </p>
      <Loaded state={state}>
        {({ windows }) =>
          windows.length === 0 ? (
            <Empty text="No upcoming maintenance." />
          ) : (
            <ul className="stack" style={{ gap: "var(--space-sm)", margin: 0, paddingLeft: "var(--space-lg)" }}>
              {windows.map((w) => (
                <li key={w.windowId}>
                  <strong>{w.deviceLabel}</strong>: {dateTime(w.startsAtMs)} to {dateTime(w.endsAtMs)}: {w.reason}
                  <span className="muted small"> · Scheduled by {w.scheduledByName ?? "unknown"}.</span>{" "}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void run("fleet:cancelMaintenance", { windowId: w.windowId }, "Window cancelled.")}
                  >
                    Cancel window
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!window_) return;
          void run("fleet:scheduleMaintenance", { deviceId, ...window_, reason }, "Maintenance scheduled.");
        }}
      >
        <label style={{ flex: "1 1 10rem" }}>
          Device
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Choose a device</option>
            {usable.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label style={{ flex: "1 1 12rem" }}>
          Starts
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label style={{ flex: "0 1 6rem" }}>
          Hours
          <input type="number" min={0.5} max={12} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label style={{ flex: "2 1 14rem" }}>
          Reason
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Software update" />
        </label>
        <button type="submit" className="btn" disabled={busy || !deviceId || !window_} style={{ alignSelf: "flex-end" }}>
          Schedule
        </button>
      </form>
      <Outcome outcome={outcome} />
    </details>
  );
}
