import { type ListStaffAccessResult } from "@itssb/contracts";
import { useEffect, useRef, useState } from "react";
import { CreatedInvitationHandoff } from "./InvitationHandoff";
import { StaffInvitationList } from "./InvitationLists";
import { StaffAccessDirectory } from "./StaffAccessDirectory";
import type { QueryState, StaffSource } from "./source";
import { Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";
import { useInvitationClock } from "./useInvitationClock";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Whether this page has seen the account confirmed as staff: from the first
 * ready answer until access is refused. A failed or loading read keeps it, so
 * the invite form and a code it just showed stay on screen meanwhile.
 */
function useConfirmedStaff(state: QueryState<unknown>): boolean {
  const [confirmed, setConfirmed] = useState(false);
  if (state.kind === "ready" && !confirmed) setConfirmed(true);
  if (state.kind === "access_unavailable" && confirmed) setConfirmed(false);
  return state.kind === "ready" || (confirmed && state.kind !== "access_unavailable");
}

/**
 * Staff invitations (docs/12 §1). A code admits one new person as staff
 * after they sign in; the server checks it, and only its hash is stored. The
 * staff access list loads on its own: its failure never hides the invite
 * form or a code just shown, which keep their own state until access is
 * refused.
 */
export function StaffTeamPage({ source }: { source: StaffSource }) {
  const clock = useInvitationClock(source);
  const directory = useStaffQuery<Ready<ListStaffAccessResult>>(source, "staffAccess:list");
  const staff = useConfirmedStaff(directory.state);
  return (
    <div className="stack">
      <Loaded state={directory.state}>{({ members }) => <StaffAccessDirectory source={source} members={members} />}</Loaded>
      {staff && <>
        <InviteStaffMember source={source} />
        <section className="card stack">
          <h2>Staff invitations</h2>
          {!clock.checking && !clock.confirmed && <button type="button" className="btn" onClick={clock.refresh}>Refresh expiry</button>}
          <p className="muted small">Revoking an invitation blocks future redemption only. A staff account that already joined remains active until explicitly deactivated in Staff access above.</p>
          <StaffInvitationList source={source} clock={clock} />
        </section>
      </>}
    </div>
  );
}

/**
 * The invite form and the one-time code it shows, kept with the person it was
 * created for. Only a creation that succeeds replaces it: while another is
 * pending, or if it fails, the earlier code, still valid, stays on screen.
 */
function InviteStaffMember({ source }: { source: StaffSource }) {
  const { busy, outcome, last, act } = useMutation(source);
  const [name, setName] = useState("");
  const [days, setDays] = useState("3");
  // Who the attempt in flight is for; its code shows, under that name, once the server has created it.
  const requestedFor = useRef("");
  const [shown, setShown] = useState<{ raw: unknown; scope: string } | null>(null);
  useEffect(() => {
    if ((last as { status?: unknown } | null)?.status === "created") setShown({ raw: last, scope: requestedFor.current });
  }, [last]);
  return (
    <section className="card stack" aria-labelledby="invite-staff">
      <h2 id="invite-staff">Invite a staff member</h2>
      <p className="muted small">
        Staff see every bus and every family&apos;s requests. The code works once, for the first person who signs in and
        enters it. Give it to them in person or by phone.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          requestedFor.current = name.trim();
          void act("staffInvitations:create", { displayName: name, ttlMs: Number(days) * DAY }, "Invitation created.");
        }}
      >
        <label style={{ flex: "1 1 12rem" }}>
          Their name
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Jamie Staff" />
        </label>
        <label style={{ flex: "0 1 8rem" }}>
          Valid for
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">1 day</option>
            <option value="3">3 days</option>
            <option value="7">7 days</option>
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()} style={{ alignSelf: "flex-end" }}>
          Create code
        </button>
      </form>
      <CreatedInvitationHandoff raw={shown?.raw ?? null} purpose="staff" scope={shown?.scope ?? ""} />
      <Outcome outcome={outcome} />
    </section>
  );
}
