import type { ServiceNotice } from "../tracking/model";
import { serviceNoticeDateLabel, serviceNoticeTitle } from "../tracking/presentation";

/** The same wording appears in the staff preview and in family tracking. */
export function ServiceNoticeContent({ notice, historical = false }: { historical?: boolean; notice: Pick<ServiceNotice, "serviceDate" | "timezone" | "status" | "lateStartMinutes" | "notice"> }) {
  return (
    <>
      <h2>{historical ? `Notice for ${notice.serviceDate}` : serviceNoticeTitle(notice)}</h2>
      <p>{notice.notice}</p>
      <p className="muted small">{serviceNoticeDateLabel(notice)}</p>
    </>
  );
}
