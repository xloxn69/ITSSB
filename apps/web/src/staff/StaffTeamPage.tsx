import { type ListStaffAccessResult } from "@itssb/contracts";
import { useState } from "react";
import { CreatedInvitationHandoff } from "./InvitationHandoff";
import { StaffInvitationList } from "./InvitationLists";
import { StaffAccessDirectory } from "./StaffAccessDirectory";
import type { StaffSource } from "./source";
import { Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";
import { useInvitationClock } from "./useInvitationClock";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Staff invitations (docs/12 §1). A code admits one new person as staff
 * after they sign in; the server checks it, and only its hash is stored.
 */
export function StaffTeamPage({ source }: { source: StaffSource }) {
  const clock = useInvitationClock(source);
  const directory = useStaffQuery<Ready<ListStaffAccessResult>>(source, "staffAccess:list");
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
        <StaffInvitationList source={source} clock={clock} />
      </section>
      </>}</Loaded>
    </div>
  );
}
