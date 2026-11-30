import type { AuditPageResult } from "@itssb/contracts";
import { useEffect, useState } from "react";
import { queryState, type QueryState, type StaffSource } from "./source";
import { Empty, Loaded, type Ready } from "./ui";

type Page = Ready<AuditPageResult>;
type Filters = {
  resourceType: string;
  resourceId: string;
  fromDate: string;
  throughDate: string;
};
const RECORD_LABELS: Record<string, string> = {
  students: "Student records",
  assignments: "Route assignments",
  runs: "Trips",
  routeVersions: "Route versions",
  device: "Bus access, credentials and maintenance",
  devices: "Device registration",
  users: "People",
  guardianLinks: "Guardian links",
  enrollmentRequests: "Enrollment requests",
  guardianLinkRequests: "Guardian link requests",
};
const RECORD_TYPES = Object.keys(RECORD_LABELS);
const dateTime = (ms: number) =>
  `${new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
const SOURCES: Record<string, string> = {
  staff_web: "Staff console",
  family_app: "Family app",
  driver_device: "Driver screen",
};
const decode = (text: string | undefined) => {
  try {
    return decodeURIComponent(text ?? "");
  } catch {
    return text ?? "";
  }
};

function useAuditHistory(source: StaffSource, filters: Filters) {
  const filterKey = JSON.stringify(filters);
  const [paging, setPaging] = useState({ filterKey, cursors: [] as string[] });
  const cursors = paging.filterKey === filterKey ? paging.cursors : [];
  const cursor = cursors.at(-1);
  const args = Object.fromEntries(
    Object.entries({ ...filters, cursor }).filter(([, value]) => value),
  );
  const key = JSON.stringify(args);
  const chainKey = JSON.stringify(cursors);
  const [answer, setAnswer] = useState<{
    source: StaffSource;
    key: string;
    state: QueryState<Page>;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: QueryState<Page>) => {
      if (active) setAnswer({ source, key, state });
    };
    const stop = source.watch(
      "audit:page",
      JSON.parse(key) as Record<string, string>,
      (raw) => {
        const state = queryState<Page>(raw, "audit:page");
        if (
          state.kind === "ready" &&
          (!Array.isArray(state.value.entries) ||
            (state.value.nextCursor !== null &&
              (typeof state.value.nextCursor !== "string" ||
                !state.value.nextCursor ||
                (JSON.parse(chainKey) as string[]).includes(
                  state.value.nextCursor,
                ))))
        )
          receive({ kind: "failed" });
        else receive(state);
      },
      () => receive({ kind: "failed" }),
    );
    return () => {
      active = false;
      stop();
    };
  }, [source, key, chainKey]);
  const state: QueryState<Page> =
    answer?.source === source && answer.key === key
      ? answer.state
      : { kind: "loading" };
  return {
    state,
    page: cursors.length + 1,
    first: () => setPaging({ filterKey, cursors: [] }),
    previous: () => setPaging({ filterKey, cursors: cursors.slice(0, -1) }),
    next: () => {
      if (state.kind === "ready" && state.value.nextCursor)
        setPaging((previous) => {
          const current =
            previous.filterKey === filterKey ? previous.cursors : [];
          return current.includes(state.value.nextCursor!)
            ? previous
            : { filterKey, cursors: [...current, state.value.nextCursor!] };
        });
    },
  };
}

export function AuditPage({
  source,
  resourceType,
  resourceId,
}: {
  source: StaffSource;
  resourceType?: string | undefined;
  resourceId?: string | undefined;
}) {
  const [filters, setFilters] = useState<Filters>(() => ({
    resourceType: decode(resourceType),
    resourceId: decode(resourceId),
    fromDate: "",
    throughDate: "",
  }));
  const [draft, setDraft] = useState(filters);
  const history = useAuditHistory(source, filters);
  const invalid =
    (!!draft.resourceId.trim() && !draft.resourceType) ||
    (!!draft.fromDate &&
      !!draft.throughDate &&
      draft.fromDate > draft.throughDate);
  const types =
    draft.resourceType && !RECORD_TYPES.includes(draft.resourceType)
      ? [draft.resourceType, ...RECORD_TYPES]
      : RECORD_TYPES;
  return (
    <section className="card stack">
      <h1>Audit log</h1>
      <p className="muted small">
        Who did what, when, and from where. It never holds codes or addresses.
        Newest server receipts first. All times and date filters use UTC; bus
        capture times remain separate.
      </p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalid) {
            history.first();
            setFilters({ ...draft, resourceId: draft.resourceId.trim() });
          }
        }}
      >
        <div className="row">
          <label>
            Record type
            <select
              aria-label="Record type"
              value={draft.resourceType}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  resourceType: e.target.value,
                  resourceId: "",
                })
              }
            >
              <option value="">All record types</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {RECORD_LABELS[type] ?? type}
                </option>
              ))}
            </select>
          </label>
          <label>
            Record ID
            <input
              value={draft.resourceId}
              maxLength={200}
              disabled={!draft.resourceType}
              onChange={(e) =>
                setDraft({ ...draft, resourceId: e.target.value })
              }
            />
          </label>
          <label>
            From date (UTC)
            <input
              type="date"
              value={draft.fromDate}
              onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })}
            />
          </label>
          <label>
            Through date (UTC)
            <input
              type="date"
              value={draft.throughDate}
              onChange={(e) =>
                setDraft({ ...draft, throughDate: e.target.value })
              }
            />
          </label>
        </div>
        {invalid && (
          <p role="alert" className="error-text">
            Choose a record type and a date range ending on or after its start.
          </p>
        )}
        <div className="row">
          <button className="btn" disabled={invalid}>
            Filter history
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => {
              const empty = {
                resourceType: "",
                resourceId: "",
                fromDate: "",
                throughDate: "",
              };
              history.first();
              setDraft(empty);
              setFilters(empty);
            }}
          >
            All history
          </button>
        </div>
      </form>
      <p className="muted small">
        {filters.resourceType
          ? `Record type: ${RECORD_LABELS[filters.resourceType] ?? filters.resourceType}${filters.resourceId ? ` · ID: ${filters.resourceId}` : ""}. `
          : "All record types. "}
        {filters.fromDate || filters.throughDate
          ? `Receipt dates (UTC): ${filters.fromDate || "earliest"} through ${filters.throughDate || "latest"}.`
          : "All receipt dates."}
      </p>
      <nav className="row" aria-label="Audit history pages">
        <button
          className="btn"
          type="button"
          disabled={history.page === 1}
          onClick={history.first}
        >
          Newest records
        </button>
        <button
          className="btn"
          type="button"
          disabled={history.page === 1}
          onClick={history.previous}
        >
          Newer records
        </button>
        <button
          className="btn"
          type="button"
          disabled={
            history.state.kind !== "ready" || !history.state.value.nextCursor
          }
          onClick={history.next}
        >
          Older records
        </button>
      </nav>
      <Loaded state={history.state}>
        {({ entries, nextCursor }) => (
          <>
            <p className="muted small">
              Page {history.page} · {entries.length} records on this page ·{" "}
              {nextCursor
                ? "Older records available"
                : "End of matching history"}
              . This is not a total count.
            </p>
            {entries.length === 0 ? (
              <Empty text="No matching records." />
            ) : (
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>Action</th>
                    <th>Record</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.auditId}>
                      <td data-label="When">
                        {dateTime(e.atMs)}
                        {e.capturedAtMs !== null && (
                          <div className="muted small">
                            done {dateTime(e.capturedAtMs)} on the bus
                          </div>
                        )}
                      </td>
                      <td data-label="Who">
                        {e.actorName}
                        {e.source && (
                          <div className="muted small">
                            {SOURCES[e.source] ?? e.source}
                          </div>
                        )}
                      </td>
                      <td data-label="Action">
                        <span>{e.action}</span>
                        {e.reason && (
                          <div className="muted small">{e.reason}</div>
                        )}
                      </td>
                      <td data-label="Record">
                        {e.resourceId ? (
                          <a
                            href={`#/staff/audit/${encodeURIComponent(e.resourceType)}/${encodeURIComponent(e.resourceId)}`}
                          >
                            {RECORD_LABELS[e.resourceType] ?? e.resourceType} ·{" "}
                            {e.resourceId}
                          </a>
                        ) : (
                          (RECORD_LABELS[e.resourceType] ?? e.resourceType)
                        )}
                      </td>
                      <td data-label="Result">
                        {e.result === "allowed" ? "Allowed" : "Denied"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </Loaded>
    </section>
  );
}
