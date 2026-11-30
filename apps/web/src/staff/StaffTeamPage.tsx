import { type ListStaffInvitationsResult, type ListStaffAccessResult, type StaffInvitationSummary } from "@itssb/contracts";
import { useState } from "react";
import { CreatedInvitationHandoff } from "./InvitationHandoff";
import { StaffAccessDirectory } from "./StaffAccessDirectory";
import { dateTime, invitationState } from "./format";
import type { StaffSource } from "./source";
import { Empty, Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";
import { useInvitationClock, unconfirmedExpiry, type InvitationClock } from "./useInvitationClock";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Staff invitations (docs/12 §1). A code admits one new person as staff
 * after they sign in; the server checks it, and only its hash is stored.
 */
export function StaffTeamPage({ source }: { source: StaffSource }) {
  const clock = useInvitationClock(source);
  const directory = useStaffQuery<Ready<ListStaffAccessResult>>(source, "staffAccess:list");
  const { state } = useStaffQuery<Ready<ListStaffInvitationsResult>>(source, "staffInvitations:list");
  const { busy, outcome, last, act } = useMutation(source);
  const [name, setName] = useState("");
  const [issuedFor, setIssuedFor] = useState("");
  const [days, setDays] = useState("3");
  return (
    <div className="stack">
      <Loaded state={directory.state}>{({ members }) => <>
      <StaffAccessDirectory source={source} members={members} />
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
            setIssuedFor(name.trim());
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
        <CreatedInvitationHandoff raw={last} purpose="staff" scope={issuedFor} />
        <Outcome outcome={outcome} />
      </section>
      <section className="card stack">
        <h2>Staff invitations</h2>
        {!clock.checking && !clock.confirmed && <button type="button" className="btn" onClick={clock.refresh}>Refresh expiry</button>}
        <p className="muted small">Revoking an invitation blocks future redemption only. A staff account that already joined remains active until explicitly deactivated in Staff access above.</p>
        <Loaded state={state}>
          {({ invitations }) =>
            invitations.length === 0 ? (
              <Empty text="No staff invitations yet." />
            ) : (
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>For</th>
                    <th>State</th>
                    <th>Issued</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((i) => (
                    <StaffInvitationRow key={i.invitationId} source={source} invitation={i} clock={clock} />
                  ))}
                </tbody>
              </table>
            )
          }
        </Loaded>
      </section>
      </>}</Loaded>
    </div>
  );
}

function StaffInvitationRow({
  source,
  invitation: i,
  clock,
}: {
  source: StaffSource;
  invitation: StaffInvitationSummary;
  clock: InvitationClock;
}) {
  const { busy, outcome, run } = useMutation(source);
  const view = invitationState(i, clock.nowMs ?? 0);
  const text = view.pending && !clock.confirmed ? unconfirmedExpiry(clock) : view.text;
  return (
    <tr>
      <td data-label="For">{i.displayName}</td>
      <td data-label="State"><div>
        <span>{text}</span>
        {(!view.pending || !clock.confirmed) && <div className="muted small">Expires {dateTime(i.expiresAtMs)}</div>}
      </div></td>
      <td data-label="Issued">
        {dateTime(i.issuedAtMs)}
        {i.issuedByName && <div className="muted small">by {i.issuedByName}</div>}
      </td>
      <td>
        {!i.revoked && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void run("staffInvitations:revoke", { invitationId: i.invitationId }, "Invitation revoked. Existing staff access is unchanged.")}
          >
            Revoke invitation
          </button>
        )}
        <Outcome outcome={outcome} />
      </td>
    </tr>
  );
}
