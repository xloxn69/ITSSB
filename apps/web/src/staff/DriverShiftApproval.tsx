import type { DeviceSummary, DriverSessionResult, DriverSummary, GrantableRouteVersion, StaffShiftApproval } from "@itssb/contracts";
import { normalizeDriverPairing } from "@itssb/contracts";
import { useEffect, useRef, useState } from "react";
import type { StaffSource } from "./source";
import { dateTime } from "./format";
import { useNow } from "./ui";

/** The bus keeps the operating secret and PIN; the office approves only the saved request. */
export function DriverShiftApproval({ source, driver, devices, routeVersions }: {
  source: StaffSource; driver: DriverSummary; devices: DeviceSummary[]; routeVersions: GrantableRouteVersion[];
}) {
  const [deviceId, setDeviceId] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [hours, setHours] = useState("8");
  const [intent, setIntent] = useState<StaffShiftApproval | null>(null);
  const [result, setResult] = useState<DriverSessionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receivedAt, setReceivedAt] = useState(0);
  const generation = useRef(0);
  const now = useNow();
  useEffect(() => () => { generation.current++; }, []);
  const receiptRequest = result?.requestId;
  useEffect(() => {
    if (!intent || !receiptRequest) return;
    let active = true;
    const unsubscribe = source.watch("driverSessions:forStaff", { deviceId: intent.deviceId, requestId: receiptRequest }, raw => {
      if (!active) return;
      const answer = shiftAnswer(raw);
      if (answer && answer.requestId === receiptRequest) {
        setResult(answer); setProblem(null); setReceivedAt(Date.now());
      } else { setProblem("Delivery cannot be checked. Nothing is assumed installed."); }
    }, () => { if (active) setProblem("Delivery cannot be checked. Last receipt below may be old."); });
    return () => { active = false; unsubscribe(); };
  }, [source, intent, receiptRequest]);
  async function approve() {
    const code = normalizeDriverPairing(pairingCode);
    if (!intent && !code) { setProblem("Enter the 10-character pairing code shown on this bus."); return; }
    const saved = intent ?? { deviceId, pairingCode: code!, driverUserId: driver.userId,
      routeVersionIds: [...chosen].sort(), ttlMs: Number(hours) * 3600_000 };
    const current = ++generation.current;
    setIntent(saved); setBusy(true); setProblem(null);
    try {
      const raw = await source.mutate("driverSessions:approve", { ...saved });
      if (current !== generation.current) return;
      const answer = shiftAnswer(raw);
      if (answer) { setResult(answer); setReceivedAt(Date.now()); }
      else setProblem("Staff access is required, or the server answer could not be read. No installation is assumed.");
    } catch {
      if (current === generation.current) setProblem("No answer. Retry the saved approval to check its original scope and expiry.");
    } finally { if (current === generation.current) setBusy(false); }
  }
  const locked = busy || intent !== null;
  const grant = result && "grant" in result ? result.grant : null;
  const checked = result && "lastCheckedAtMs" in result ? result.lastCheckedAtMs : null;
  const checkAge = checked === null || result === null ? null : Math.max(0, result.serverNowMs - checked + Math.max(0, now - receivedAt));
  return <details className="shift-approval">
    <summary>Approve a shift on the bus</summary>
    <p className="muted small">On the safely stopped bus, choose Set up shift and set a PIN. Confirm the bus, driver and routes here. The bus downloads and installs the approval without a restart.</p>
    <form className="stack" onSubmit={event => { event.preventDefault(); void approve(); }}>
      <div className="row">
        <label>Bus device<select aria-label="Bus device" disabled={locked} value={deviceId} onChange={event => setDeviceId(event.target.value)}>
          <option value="">Choose the bus</option>{devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}{device.busLabel ? ` (${device.busLabel})` : ""}</option>)}
        </select></label>
        <label>Pairing code<input aria-label="Pairing code" disabled={locked} value={pairingCode} maxLength={16} autoComplete="off" spellCheck={false} onChange={event => setPairingCode(event.target.value)} /></label>
        <label>Valid for<select aria-label="Valid for" disabled={locked} value={hours} onChange={event => setHours(event.target.value)}>{["4", "8", "12", "16"].map(hour => <option key={hour} value={hour}>{hour} hours</option>)}</select></label>
      </div>
      <fieldset disabled={locked} className="stack flush"><legend>Approved routes for {driver.displayName}</legend>
        {routeVersions.length === 0 && <p>No approved routes. Approve one in Route review first.</p>}
        {routeVersions.map(route => <label className="choice" key={route.routeVersionId}><input type="checkbox" checked={chosen.includes(route.routeVersionId)} onChange={event => setChosen(previous => event.target.checked ? [...previous, route.routeVersionId] : previous.filter(id => id !== route.routeVersionId))} /><span>{route.label}</span></label>)}
      </fieldset>
      <div className="row"><button className="btn btn-primary" type="submit" disabled={busy || (!intent && (!deviceId || !normalizeDriverPairing(pairingCode) || chosen.length === 0))}>{busy ? "Checking…" : intent ? "Retry saved approval" : "Approve shift"}</button>
        {intent && <button className="btn" type="button" disabled={busy} onClick={() => { generation.current++; setIntent(null); setResult(null); setProblem(null); }}>New approval</button>}</div>
    </form>
    {problem && <p className="error" role="alert">{problem}</p>}
    {result && <section className="card stack" aria-label="Shift delivery receipt">
      {/* Announce only delivery transitions; the advancing contact age stays out of every live region. */}
      <div role="status" aria-live="polite" aria-atomic="true"><h3>{SHIFT_STATUS[result.status]}</h3></div>
      {result.status === "refused" && <p>{result.message}</p>}
      {grant && <p>{grant.driverName} · {grant.routeVersions.map(route => route.label).join(", ")} · expires {dateTime(grant.expiresAtMs)}</p>}
      {result.status === "approved" && <p>Approved by the office. The bus has not acknowledged download or installation.</p>}
      {result.status === "downloaded" && <p>The bus acknowledged download. Installation is still pending; no departure authority yet.</p>}
      {result.status === "installed" && <p>The bus acknowledged installation at {dateTime(result.installedAtMs!)}. This is its last receipt, not proof it is online now.</p>}
      {checkAge !== null && checked !== null && <p className="muted small">Last bus check {contactAge(checkAge)} ({dateTime(checked)}). Offline revocation takes effect when the bus reconnects; the original expiry still applies.</p>}
    </section>}
    <p className="muted small">Renewal, a relief driver or a forgotten PIN needs a new bus request. Finish the trip first; use Buses &amp; devices to cancel a trip when necessary. Revocation prevents new authorized actions; saved telemetry still uploads.</p>
  </details>;
}

/** Passive contact age in whole minutes, so it changes at most once a minute. */
export function contactAge(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return minutes === 0 ? "less than a minute ago" : `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
}

const SHIFT_STATUS = { pending: "Waiting for office approval", approved: "Approved; waiting for the bus", downloaded: "Downloaded; not installed", installed: "Installation acknowledged", expired: "Expired; start a new request", revoked: "Access withdrawn", superseded: "Replaced by a newer bus request", refused: "Approval refused" } as const;

export function shiftAnswer(raw: unknown): DriverSessionResult | null {
  if (!raw || typeof raw !== "object") return null;
  const result = raw as Record<string, unknown>;
  const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
  const ms = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (result.schemaVersion !== 1 || typeof result.requestId !== "string" || !ms(result.serverNowMs) || typeof result.status !== "string" || !Object.hasOwn(SHIFT_STATUS, result.status)) return null;
  if (result.status === "pending" && !ms(result.pairingExpiresAtMs)) return null;
  if (["approved", "downloaded", "installed"].includes(result.status)) {
    const grant = result.grant as Record<string, unknown> | null;
    if (!grant || !text(grant.grantId) || !text(grant.driverUserId) || !text(grant.deviceId) || !text(grant.driverName) || !ms(grant.issuedAtMs) || !ms(grant.expiresAtMs) || grant.expiresAtMs <= grant.issuedAtMs || grant.expiresAtMs > grant.issuedAtMs + 16 * 3600_000 || !Array.isArray(grant.routeVersions) || grant.routeVersions.length === 0 || grant.routeVersions.length > 20 || grant.routeVersions.some(route => !route || !text(route.routeVersionId) || !text(route.label))) return null;
    for (const field of ["downloadedAtMs", "installedAtMs", "lastCheckedAtMs"]) {
      if (result[field] !== null && (!ms(result[field]) || result[field] > result.serverNowMs)) return null;
    }
    if (result.status === "downloaded" && !ms(result.downloadedAtMs)) return null;
    if (result.status === "installed" && (!ms(result.installedAtMs) || !ms(result.downloadedAtMs))) return null;
    if (ms(result.downloadedAtMs) && result.downloadedAtMs < grant.issuedAtMs) return null;
    if (ms(result.installedAtMs) && (!ms(result.downloadedAtMs) || result.installedAtMs < result.downloadedAtMs)) return null;
  }
  if (result.status === "refused" && (!text(result.code) || !text(result.message))) return null;
  return raw as DriverSessionResult;
}
