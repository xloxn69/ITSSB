import type { SchoolTransportContact, SchoolTransportContactResult } from "@itssb/contracts";
import type { FamilySource } from "./familySource";
import { useFamilyQuery } from "./useFamilyQuery";

export function SchoolContactDetails({ contact }: { contact: SchoolTransportContact }) {
  return <div className="stack school-contact">
    <strong>{contact.officeName}</strong>
    {contact.hours && <p className="muted small">{contact.hours}</p>}
    <div className="row">
      {contact.phone && <a className="btn" href={`tel:${contact.phone.replace(/[^+\d]/g, "")}`}>{contact.phone}</a>}
      {contact.email && <a className="btn" href={`mailto:${contact.email}`}>{contact.email}</a>}
    </div>
  </div>;
}

export function useSchoolContact(source: FamilySource) {
  return useFamilyQuery<SchoolTransportContactResult>(source, "schoolContact:get", {});
}

export function SchoolHelpPage({ source }: { source: FamilySource }) {
  const school = useSchoolContact(source);
  const contact = school.kind === "ready" && school.value.status === "ready" ? school.value.contact : null;
  return <section className="card stack">
    <h1>Transport help</h1>
    {contact ? <SchoolContactDetails contact={contact} /> : <>
      {school.kind === "loading" && <p role="status">Checking the school’s contact details…</p>}
      {school.kind === "failed" && <div className="row">
        <p>Couldn’t check the school’s contact details.</p>
        <button className="btn" type="button" onClick={school.retry}>Try again</button>
      </div>}
      {school.kind === "ready" && <p>{school.value.status === "access_unavailable"
        ? "Sign in again to see the published contact." : "The school has not published its transport contact."}</p>}
      <p>Use the phone number, email or family portal the school usually provides.</p>
    </>}
    <p>For a pending or rejected request, the transport office can review the reason and tell you what to do next.</p>
    <a className="btn" href="#/requests">View my requests</a>
    <div className="stack">
      <h2>Sign-in changes and account closure</h2>
      <p>Ask the school before creating another account. The office can verify your identity and explain which student links
        and sign-in access would change, and which school records it must keep.</p>
    </div>
  </section>;
}
