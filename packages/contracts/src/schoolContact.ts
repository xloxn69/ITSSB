import type { SCHEMA_VERSION } from "./index.js";
import type { AccessUnavailable } from "./tracking.js";

export const MAX_TRANSPORT_OFFICE_NAME_LENGTH = 100;
export const MAX_TRANSPORT_PHONE_LENGTH = 30;
export const MAX_TRANSPORT_EMAIL_LENGTH = 254;
export const MAX_TRANSPORT_HOURS_LENGTH = 160;
export const SCHOOL_CONTACT_REFUSAL_CODES = ["invalid_contact", "missing_channel"] as const;

export interface SchoolTransportContact {
  officeName: string;
  phone: string | null;
  email: string | null;
  hours: string | null;
}

export type SchoolTransportContactResult = {
  schemaVersion: typeof SCHEMA_VERSION;
  status: "ready";
  serverNowMs: number;
  contact: SchoolTransportContact | null;
} | AccessUnavailable;
