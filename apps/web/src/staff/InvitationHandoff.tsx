import { formatToken, normalizeToken, TOKEN_LINK_PATHS } from "@itssb/contracts";
import { colors, tokensCss } from "@itssb/ui";
import createQr from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { dateTime, DIRECTION_LABEL } from "./format";

type Purpose = "route_enrollment" | "guardian_link" | "staff";
const TITLE: Record<Purpose, string> = {
  route_enrollment: "Route enrollment invitation",
  guardian_link: "Guardian invitation",
  staff: "Staff invitation",
};
const GUIDANCE: Record<Purpose, string> = {
  route_enrollment: "Families open this web link, sign in, and review the route before asking to join. The school must approve each request.",
  guardian_link: "Give this single-use invitation only to the intended guardian. They sign in with their own account and request the link; the school must approve it.",
  staff: "Give this single-use invitation only to the intended staff member. They sign in with their own account and confirm Join as staff. It grants school-wide staff access.",
};

/** Links use this website's existing entry points; no native association is assumed. */
export function invitationWebLink(token: string, purpose: Purpose, origin: string): string {
  const link = new URL(purpose === "staff" ? "/join-staff" : TOKEN_LINK_PATHS[purpose], origin);
  link.searchParams.set("token", token);
  return link.href;
}

function qrPath(text: string) {
  const qr = createQr(0, "M"); qr.addData(text); qr.make();
  const count = qr.getModuleCount();
  let path = "";
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) {
    if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
  }
  return { size: count + 8, path };
}

function InvitationQr({ link, title }: { link: string; title: string }) {
  const qr = useMemo(() => qrPath(link), [link]);
  return <svg xmlns="http://www.w3.org/2000/svg" className="invitation-qr" viewBox={`0 0 ${qr.size} ${qr.size}`}
    role="img" aria-label={`${title} QR code`} shapeRendering="crispEdges">
    <rect width={qr.size} height={qr.size} fill={colors.light.surface} />
    <path d={qr.path} fill={colors.light.textPrimary} />
  </svg>;
}

/** Print just this invitation, never the surrounding student directory or other codes. */
function printInvitation(panel: HTMLElement, title: string): boolean {
  const paper = window.open("", "_blank");
  if (!paper) return false;
  paper.opener = null;
  try {
    const doc = paper.document;
    doc.title = title;
    doc.documentElement.lang = "en";
    const referrer = doc.createElement("meta"); referrer.name = "referrer"; referrer.content = "no-referrer";
    const style = doc.createElement("style");
    style.textContent = `${tokensCss()}
      body { font-family:var(--font-family); color:${colors.light.textPrimary}; background:${colors.light.surface}; margin:var(--space-xxl); }
      h1 { font-size:var(--font-size-headline); } p { margin:var(--space-md) 0; }
      .invitation-qr { display:block; width:calc(var(--space-xxl) * 8); max-width:100%; height:auto; }
      .code-display { font-family:monospace; font-size:var(--font-size-headline); overflow-wrap:anywhere; }
      .invitation-web-link { overflow-wrap:anywhere; }
      svg { print-color-adjust:exact; -webkit-print-color-adjust:exact; }`;
    doc.head.append(referrer, style);
    const heading = doc.createElement("h1"); heading.textContent = title;
    doc.body.append(heading);
    for (const node of panel.querySelectorAll("[data-invitation-paper]")) doc.body.append(doc.importNode(node, true));
    paper.focus();
    paper.requestAnimationFrame(() => { paper.print(); });
    return true;
  } catch { paper.close(); return false; }
}

export function CreatedInvitationHandoff({ raw, purpose, scope }: { raw: unknown; purpose: Purpose; scope: string }) {
  const created = raw as {
    status?: unknown; token?: unknown; expiresAtMs?: unknown; routeLabel?: unknown; routeDirection?: unknown;
  } | null;
  if (created?.status !== "created" || typeof created.token !== "string" || typeof created.expiresAtMs !== "number"
    || !Number.isFinite(created.expiresAtMs)) return null;
  const token = normalizeToken(created.token);
  if (!token) return null;
  const { routeLabel, routeDirection } = created;
  const confirmedScope = purpose === "route_enrollment" && typeof routeLabel === "string" && routeLabel
    ? routeLabel + (routeDirection === "to_school" || routeDirection === "from_school"
      ? ` · ${DIRECTION_LABEL[routeDirection]}` : "")
    : scope;
  return <InvitationHandoff key={token} token={token} purpose={purpose} scope={confirmedScope} expiresAtMs={created.expiresAtMs} />;
}

function InvitationHandoff({ token, purpose, scope, expiresAtMs }: { token: string; purpose: Purpose; scope: string; expiresAtMs: number }) {
  const [feedback, setFeedback] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, []);
  const link = invitationWebLink(token, purpose, location.origin);
  const title = TITLE[purpose];
  async function copy(value: string, success: string) {
    try { await navigator.clipboard.writeText(value); setFeedback(success); }
    catch { setFeedback("Couldn't copy. Select the code below and copy it manually."); }
  }
  return <section className="card stack secret-panel invitation-handoff" aria-label={title}>
    <h3 ref={heading} tabIndex={-1}>{title}</h3>
    <p data-invitation-paper>For {scope}</p>
    <p className="muted small" data-invitation-paper>{GUIDANCE[purpose]}</p>
    <p className="muted small" data-invitation-paper>Save or share this now. The original code is shown only here and cannot be recovered later.</p>
    <div className="row">
      <button type="button" className="btn" onClick={() => void copy(formatToken(token), "Code copied.")}>Copy code</button>
      <button type="button" className="btn" onClick={() => void copy(link, "Invitation link copied.")}>Copy invitation link</button>
      <button type="button" className="btn" onClick={event => {
        const panel = event.currentTarget.closest<HTMLElement>(".invitation-handoff");
        if (!panel || !printInvitation(panel, title)) setFeedback("Couldn't open printing. Copy the code or invitation link instead.");
      }}>Print QR</button>
    </div>
    <p role="status" className="small">{feedback}</p>
    <p className="code-display" data-invitation-paper>{formatToken(token)}</p>
    <div data-invitation-paper><InvitationQr link={link} title={title} /></div>
    <p className="small invitation-web-link" data-invitation-paper>{link}</p>
    <p className="small" data-invitation-paper>Expires {dateTime(expiresAtMs)}. The school checks whether it is still usable when someone submits it.</p>
    <p className="muted small">Lost or expired? Revoke the old invitation, then create a new one. <a href={purpose === "staff" ? "#/staff/team" : "#/staff/invitations"}>View issued invitations</a>.</p>
  </section>;
}
