import { isValidTimeZone, type ListServiceDaysResult, type ServiceDay } from "@itssb/contracts";
import { useState } from "react";
import { ServiceNoticeContent } from "../family/ServiceNoticeContent";
import { dateTime, serviceDateLabel } from "./format";
import type { StaffSource } from "./source";
import { Empty, Loaded, Outcome, type Ready, useMutation, useStaffQuery } from "./ui";

export function CalendarPage({ source }: { source: StaffSource }) {
  const { state } = useStaffQuery<Ready<ListServiceDaysResult>>(source, "calendar:listDays");
  return (
    <section className="card stack">
      <h1>Service exceptions</h1>
      <p className="muted small">
        Record a school-wide closure or late start for all routes. This list does not verify a recurring schedule.
        Families see the current day&apos;s notice when they open or refresh the app. Saving does not queue a push
        notification; use the school&apos;s usual channel for proactive delivery. Past days can&apos;t be changed.
      </p>
      <Loaded state={state}>
        {(data) => <CalendarContent key={data.serviceTimezone ?? "unconfigured"} data={data} source={source} />}
      </Loaded>
    </section>
  );
}

export function CalendarContent({ data, source }: { data: Ready<ListServiceDaysResult>; source: StaffSource }) {
  const { days, serviceTimezone } = data;
  const [zone, setZone] = useState(serviceTimezone ?? "");
  const [date, setDate] = useState("");
  const [status, setStatus] = useState<"no_service" | "late_start">("no_service");
  const [minutes, setMinutes] = useState("120");
  const [notice, setNotice] = useState("");
  const { busy, outcome, run } = useMutation(source);
  const legacy = days.find((d) => d.serviceDate === date && d.timezone !== serviceTimezone);
  const validZone = !/^[+-]/.test(zone) && isValidTimeZone(zone);
  const validDelay = status !== "late_start" || (Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 240);
  function edit(day: ServiceDay) {
    setDate(day.serviceDate);
    setStatus(day.status);
    setMinutes(String(day.lateStartMinutes ?? 120));
    setNotice(day.notice);
  }
  return (
    <>
      <p className="muted small">School service time zone: {serviceTimezone ?? "Not configured"}</p>
      {!serviceTimezone && <p role="status">Configure the school&apos;s time zone before saving exceptions. Existing notices keep their recorded dates and zones.</p>}
      <details open={!serviceTimezone}>
        <summary>School time zone settings</summary>
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          if (!validZone) return;
          if (serviceTimezone && zone !== serviceTimezone && !window.confirm(`Use ${zone} for new exceptions? Existing exceptions keep their recorded dates and zones; review them separately.`)) return;
          void run("calendar:setServiceTimezone", { timezone: zone }, "School time zone saved. Existing exceptions are unchanged.");
        }}>
          <label>
            School IANA time zone
            <input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="America/New_York" autoCapitalize="none" spellCheck={false} />
          </label>
          <p className="muted small">Choose the school&apos;s location, even when your computer is elsewhere. Changes apply to new exceptions only.</p>
          <button type="submit" className="btn" disabled={busy || !validZone || zone === serviceTimezone}>Save school time zone</button>
        </form>
      </details>
      {days.length === 0 ? <Empty text="No service exceptions are recorded." /> : (
        <div className="stack">
          {days.map((d) => (
            <article key={d.serviceDate} className="card stack">
              <h2>{serviceDateLabel(d.serviceDate)}</h2>
              <span className="badge">{d.status === "no_service" ? "No service" : `Late start: ${d.lateStartMinutes} min`}</span>
              <p>{d.notice}</p>
              <p className="muted small">{d.serviceDate} ({d.timezone}). Set by {d.setByName ?? "unknown"}, {dateTime(d.setAtMs)}.</p>
              {d.timezone !== serviceTimezone && <p className="muted small">Recorded zone retained. To change its zone, explicitly remove this exception and create a replacement; past days stay unchanged.</p>}
              <div className="row">
                <button type="button" className="btn" disabled={busy || !serviceTimezone} onClick={() => edit(d)}>Edit exception</button>
                <button type="button" className="btn" disabled={busy} onClick={() => {
                  if (window.confirm(`Remove the exception for ${d.serviceDate} (${d.timezone}) from all routes? This does not confirm normal service or send a push notification.`)) {
                    void run("calendar:removeDay", { serviceDate: d.serviceDate }, "Exception removed. No push notification was queued.");
                  }
                }}>Remove</button>
              </div>
            </article>
          ))}
        </div>
      )}
      <form className="card stack" onSubmit={(e) => {
        e.preventDefault();
        if (!serviceTimezone || legacy || !validDelay || !notice.trim() || !date) return;
        void run("calendar:setDay", {
          serviceDate: date, timezone: serviceTimezone, status, notice,
          ...(status === "late_start" ? { lateStartMinutes: Number(minutes) } : {}),
        }, "Exception saved for all routes. Families can see it on that service day when they open or refresh the app. No push notification was queued.");
      }}>
        <h2>Add or change an exception</h2>
        <fieldset disabled={busy || !serviceTimezone} className="stack service-exception-fields">
          <div className="row">
            <label>
              Affected service date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              Service
              <select value={status} onChange={(e) => setStatus(e.target.value as "no_service" | "late_start")}>
                <option value="no_service">No service</option>
                <option value="late_start">Late start</option>
              </select>
            </label>
            {status === "late_start" && <label>
              Minutes late
              <input type="number" min={1} max={240} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </label>}
          </div>
          <label>
            Notice for families
            <input value={notice} maxLength={200} onChange={(e) => setNotice(e.target.value)} placeholder="Snow day: no buses" />
          </label>
          <p className="muted small">Affected: {date || "Choose a date"} ({serviceTimezone ?? "school zone not configured"}) · All routes</p>
          {legacy && <p role="status">This date already has an exception in {legacy.timezone}. Its zone is retained. Remove it explicitly before creating a replacement.</p>}
          {date && notice.trim() && serviceTimezone && validDelay && !legacy && <section className="card stack" aria-label="Family notice preview">
            <p className="muted small">Family preview on the affected service day</p>
            <ServiceNoticeContent notice={{ serviceDate: date, timezone: serviceTimezone, status, lateStartMinutes: status === "late_start" ? Number(minutes) : null, notice: notice.trim() }} />
          </section>}
          <button type="submit" className="btn btn-primary" disabled={!date || !notice.trim() || !validDelay || !!legacy}>Save exception</button>
        </fieldset>
      </form>
      <Outcome outcome={outcome} />
    </>
  );
}
