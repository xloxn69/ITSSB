import {
  MAX_TRANSPORT_EMAIL_LENGTH,
  MAX_TRANSPORT_HOURS_LENGTH,
  MAX_TRANSPORT_OFFICE_NAME_LENGTH,
  MAX_TRANSPORT_PHONE_LENGTH,
  type SchoolTransportContactResult,
} from "@itssb/contracts";
import type { StaffSource } from "./source";
import { Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";

export function SchoolContactSettings({ source }: { source: StaffSource }) {
  const { state, retry } = useStaffQuery<Ready<SchoolTransportContactResult>>(source, "schoolContact:get");
  const { busy, outcome, run } = useMutation(source);
  return <details className="card stack">
    <summary>Family transport contact</summary>
    <p>Publish a school office number or email. Signed-in families can see these details before their request is approved.</p>
    <Loaded state={state}>{({ contact }) => <form className="stack" key={JSON.stringify(contact)} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void run("schoolContact:save", {
        officeName: String(data.get("officeName") ?? ""),
        phone: String(data.get("phone") ?? ""),
        email: String(data.get("email") ?? ""),
        hours: String(data.get("hours") ?? ""),
      }, "Family transport contact published.");
    }}>
      <fieldset className="stack school-contact-fields" disabled={busy}>
        <legend>Office details</legend>
        <label>Office name
          <input name="officeName" defaultValue={contact?.officeName} required maxLength={MAX_TRANSPORT_OFFICE_NAME_LENGTH} />
        </label>
        <div className="row">
          <label>Office phone
            <input name="phone" type="tel" defaultValue={contact?.phone ?? ""} maxLength={MAX_TRANSPORT_PHONE_LENGTH} />
          </label>
          <label>Office email
            <input name="email" type="email" defaultValue={contact?.email ?? ""} maxLength={MAX_TRANSPORT_EMAIL_LENGTH} />
          </label>
        </div>
        <label>Office hours (optional)
          <input name="hours" defaultValue={contact?.hours ?? ""} maxLength={MAX_TRANSPORT_HOURS_LENGTH} />
        </label>
        <div className="row">
          <button className="btn btn-primary" type="submit">Publish contact</button>
          {contact && <button className="btn" type="button" onClick={() => {
            if (confirm("Remove this contact from family help?")) void run("schoolContact:clear", {}, "Published contact removed.");
          }}>Remove contact</button>}
        </div>
      </fieldset>
    </form>}</Loaded>
    {state.kind === "failed" && <button className="btn" type="button" onClick={retry}>Retry contact lookup</button>}
    <Outcome outcome={outcome} />
  </details>;
}
