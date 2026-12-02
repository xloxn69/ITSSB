import {
  countSearchTerms,
  type InvitationListPurpose,
  type InvitationPageResult,
  type InvitationScope,
  type InvitationScopesResult,
  type InvitationSummary,
  MAX_INVENTORY_SEARCH_LENGTH,
  MAX_INVENTORY_SEARCH_TERMS,
  STAFF_INVENTORY_PAGE_SIZE,
  type StaffInvitationPageResult,
  type StaffInvitationSummary,
} from "@itssb/contracts";
import { useEffect, useState } from "react";
import { DIRECTION_LABEL, dateTime, invitationState } from "./format";
import { queryState, type StaffSource } from "./source";
import { Empty, Notice, Outcome, type Ready, useMutation } from "./ui";
import { type InventoryPage, type InventoryPages, type PageState, refusal, useInventoryPages } from "./useInventoryPages";
import { type InvitationClock, unconfirmedExpiry } from "./useInvitationClock";

/**
 * Paged invitation lists (docs/12): route and guardian invitations on the
 * Invitations page, staff invitations on the Staff page. Every invitation on
 * the server is reachable a page at a time; counts describe the page shown,
 * never a total. The one-time code from creating an invitation lives outside
 * these lists, so paging or a failed page read never hides it.
 */

/** Why the server could not run this search, or null when it can. */
function searchProblem(text: string): string | null {
  const trimmed = text.trim();
  const terms = countSearchTerms(trimmed);
  if (trimmed && terms === 0) return "Search with letters or numbers.";
  if (terms > MAX_INVENTORY_SEARCH_TERMS) return `Use at most ${MAX_INVENTORY_SEARCH_TERMS} words in a search.`;
  return null;
}

/** Paging controls and what the page shown holds: never a total. */
function PageNav<T extends InventoryPage>({ pages, label, count, noun, searching }: {
  pages: InventoryPages<T>;
  label: string;
  count: number | null;
  noun: { one: string; many: string };
  searching: boolean;
}) {
  const value = pages.state.kind === "ready" ? pages.state.value : null;
  return (
    <>
      <nav className="row" aria-label={`${label} pages`}>
        <button type="button" className="btn" disabled={pages.page === 1} onClick={pages.previous}>Previous page</button>
        <button type="button" className="btn" disabled={!value?.nextCursor} onClick={pages.next}>Next page</button>
        {pages.page > 1 && <button type="button" className="btn" onClick={pages.first}>First page</button>}
      </nav>
      {value && count !== null && (
        <p className="muted small" role="status">
          {searching
            ? `Page ${pages.page} · ${count} ${count === 1 ? "match" : "matches"} on this page · ${value.nextCursor ? "More matches available" : "No more matches returned"}.`
            : `Page ${pages.page} · ${count} ${count === 1 ? noun.one : noun.many} on this page · ${value.nextCursor ? "More available" : "End of results"}. Not a total count.`}
        </p>
      )}
    </>
  );
}

/** Loading, failure with Retry, refusal, no access and not found: nothing from an earlier answer is assumed. */
function PageStates({ state, retry, noun, notFound }: { state: PageState<unknown>; retry: () => void; noun: string; notFound: string }) {
  switch (state.kind) {
    case "loading":
      return <p className="muted" aria-busy="true">Loading {noun}…</p>;
    case "failed":
      return (
        <>
          <Notice title="Something went wrong" detail={`Couldn't load this page of ${noun}. Nothing shown here is assumed. Check your connection, then retry.`} />
          <button type="button" className="btn" onClick={retry} style={{ alignSelf: "flex-start" }}>Retry</button>
        </>
      );
    case "access_unavailable":
      return state.reason === "unauthenticated"
        ? <Notice title="Signed out" detail="Sign in again with a staff account." />
        : <Notice title="Staff access needed" detail="This account isn't a staff account. Ask an administrator for access." />;
    case "refused":
      return <p role="alert" className="error-text">{state.message} Change the search, or show all {noun}.</p>;
    case "not_found":
      return <p className="error-text">{notFound}</p>;
    case "ready":
      return null;
  }
}

// MARK: Route and guardian invitations

const KIND = {
  route_enrollment: { list: "route", subject: "route", subjects: "routes" },
  guardian_link: { list: "guardian", subject: "student", subjects: "students" },
} as const;

/**
 * Issued route or guardian invitations. With no route or student chosen,
 * every invitation of the kind, newest first; staff can find a route or
 * student by name and list only theirs. Changing the kind or the choice
 * starts again at the first page.
 */
export function IssuedInvitations({ source, clock }: { source: StaffSource; clock: InvitationClock }) {
  const [purpose, setPurpose] = useState<InvitationListPurpose>("route_enrollment");
  const [scope, setScope] = useState<InvitationScope | null>(null);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const kind = KIND[purpose];
  const reset = () => { setScope(null); setText(""); setQuery(""); setProblem(null); };
  return (
    <div className="stack">
      <label style={{ maxWidth: "20rem" }}>
        Show
        <select value={purpose} onChange={(event) => { setPurpose(event.target.value as InvitationListPurpose); reset(); }}>
          <option value="route_enrollment">Route invitations</option>
          <option value="guardian_link">Guardian invitations</option>
        </select>
      </label>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const found = searchProblem(text);
          setProblem(found);
          if (!found) setQuery(text.trim());
        }}
      >
        <label>
          Find a {kind.subject} by name
          <input type="search" value={text} maxLength={MAX_INVENTORY_SEARCH_LENGTH} onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="row">
          <button type="submit" className="btn">Find {kind.subject}</button>
          {(scope || query) && (
            <button type="button" className="btn" onClick={reset}>Show all {kind.list} invitations</button>
          )}
        </div>
        {problem && <p role="alert" className="error-text small flush">{problem}</p>}
      </form>
      {query && <ScopeMatches key={`${purpose}:${query}`} source={source} purpose={purpose} text={query} chosen={scope} onChoose={setScope} />}
      <p className="muted small">
        {scope
          ? `Invitations for ${scope.label}${scope.direction ? ` · ${DIRECTION_LABEL[scope.direction]}` : ""}, newest first.`
          : `Every ${kind.list} invitation on the server, newest first, ${STAFF_INVENTORY_PAGE_SIZE} at a time.`}
      </p>
      <InvitationPage key={`${purpose}:${scope?.scopeId ?? "all"}`} source={source} clock={clock} purpose={purpose} scope={scope} />
    </div>
  );
}

/** The routes or students matching a name search; each answer belongs to its kind and text. */
function useInvitationScopes(source: StaffSource, purpose: InvitationListPurpose, text: string) {
  const key = JSON.stringify({ purpose, text });
  const [refresh, setRefresh] = useState(0);
  const [answer, setAnswer] = useState<{ source: StaffSource; key: string; refresh: number; state: PageState<Ready<InvitationScopesResult>> } | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (state: PageState<Ready<InvitationScopesResult>>) => { if (active) setAnswer({ source, key, refresh, state }); };
    const unsubscribe = source.watch("enrollment:invitationScopes", JSON.parse(key) as Record<string, string>, (raw) => {
      const refused = refusal(raw);
      if (refused !== null) return receive({ kind: "refused", message: refused });
      const state = queryState<Ready<InvitationScopesResult>>(raw, "enrollment:invitationScopes");
      if (state.kind === "ready" && (!Array.isArray(state.value.scopes) || typeof state.value.complete !== "boolean")) return receive({ kind: "failed" });
      receive(state);
    }, () => receive({ kind: "failed" }));
    return () => { active = false; unsubscribe(); };
  }, [source, key, refresh]);
  const state: PageState<Ready<InvitationScopesResult>> =
    answer?.source === source && answer.key === key && answer.refresh === refresh ? answer.state : { kind: "loading" };
  return { state, retry: () => setRefresh((n) => n + 1) };
}

function ScopeMatches({ source, purpose, text, chosen, onChoose }: {
  source: StaffSource;
  purpose: InvitationListPurpose;
  text: string;
  chosen: InvitationScope | null;
  onChoose: (scope: InvitationScope) => void;
}) {
  const { state, retry } = useInvitationScopes(source, purpose, text);
  const kind = KIND[purpose];
  if (state.kind === "loading") return <p className="muted small" aria-busy="true">Finding {kind.subjects}…</p>;
  if (state.kind === "refused") return <p role="alert" className="error-text small">{state.message} Change the search.</p>;
  if (state.kind === "access_unavailable" || state.kind === "not_found") return <PageStates state={state} retry={retry} noun={kind.subjects} notFound="" />;
  if (state.kind === "failed") {
    return (
      <div className="row">
        <p className="error-text small flush">Couldn&apos;t search {kind.subjects}. Nothing is assumed.</p>
        <button type="button" className="btn" onClick={retry}>Retry search</button>
      </div>
    );
  }
  const { scopes, complete } = state.value;
  if (scopes.length === 0) return <p className="muted small">No {kind.subject} matches &quot;{text}&quot;. Try another name.</p>;
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }}>
      <ul className="staff-inventory-options" aria-label={`Matching ${kind.subjects}`}>
        {scopes.map((s) => (
          <li key={s.scopeId}>
            <button type="button" aria-pressed={chosen?.scopeId === s.scopeId} onClick={() => onChoose(s)}>
              <strong>{s.label}</strong>
              <span className="muted small">{s.direction ? DIRECTION_LABEL[s.direction] : purpose === "guardian_link" ? "Student" : "Route"}</span>
            </button>
          </li>
        ))}
      </ul>
      {!complete && <p className="muted small">More {kind.subjects} match than are listed. Use a more specific name.</p>}
    </div>
  );
}

function InvitationPage({ source, clock, purpose, scope }: {
  source: StaffSource;
  clock: InvitationClock;
  purpose: InvitationListPurpose;
  scope: InvitationScope | null;
}) {
  const pages = useInventoryPages<Ready<InvitationPageResult>>(source, "enrollment:pageInvitations", "invitations", {
    purpose,
    ...(scope ? { scopeId: scope.scopeId } : {}),
  });
  const value = pages.state.kind === "ready" ? pages.state.value : null;
  const kind = KIND[purpose];
  return (
    <div className="stack">
      <PageNav pages={pages} label="Invitation" count={value?.invitations.length ?? null} noun={{ one: "invitation", many: "invitations" }} searching={false} />
      <PageStates
        state={pages.state}
        retry={pages.retry}
        noun="invitations"
        notFound={`That ${kind.subject} is no longer listed. Show all ${kind.list} invitations, or find another ${kind.subject}.`}
      />
      {value && (value.invitations.length === 0 ? (
        <Empty
          text={scope
            ? `No invitations for ${scope.label} yet.`
            : pages.page > 1
              ? "No invitations on this page. Go back to the first page."
              : `No ${kind.list} invitations yet.`}
        />
      ) : (
        <table className="responsive-table">
          <thead>
            <tr>
              <th>For</th>
              <th>Kind</th>
              <th>State</th>
              <th>Issued</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {value.invitations.map((i) => <InvitationRow key={i.invitationId} source={source} invitation={i} clock={clock} />)}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function InvitationRow({ source, invitation: i, clock }: { source: StaffSource; invitation: InvitationSummary; clock: InvitationClock }) {
  const { busy, outcome, run } = useMutation(source);
  const state = i.revoked
    ? "Revoked"
    : i.usedAtMs !== null
      ? `Used ${dateTime(i.usedAtMs)}`
      : clock.nowMs !== null && i.expiresAtMs <= clock.nowMs
        ? "Expired"
        : !clock.confirmed ? unconfirmedExpiry(clock) : `Valid until ${dateTime(i.expiresAtMs)}`;
  const live = !i.revoked && i.usedAtMs === null && (clock.nowMs === null || i.expiresAtMs > clock.nowMs);
  return (
    <tr>
      <td data-label="For">{i.routeLabel ?? i.studentDisplayName ?? "—"}</td>
      <td data-label="Kind">{i.purpose === "route_enrollment" ? "Route" : "Guardian (single use)"}</td>
      <td data-label="State"><div>
        <span>{state}</span>
        {(!live || !clock.confirmed) && <div className="muted small">Expires {dateTime(i.expiresAtMs)}</div>}
      </div></td>
      <td data-label="Issued">
        {dateTime(i.issuedAtMs)}
        {i.issuedByName && <div className="muted small">by {i.issuedByName}</div>}
      </td>
      <td data-label="">
        {live && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Revoke this invitation? Anyone holding it can no longer use it.")) {
                void run("enrollment:revokeInvitation", { invitationId: i.invitationId }, "Revoked.");
              }
            }}
          >
            Revoke
          </button>
        )}
        <Outcome outcome={outcome} />
      </td>
    </tr>
  );
}

// MARK: Staff invitations

/** Every staff invitation, newest first, or those whose name matches, closest match first. */
export function StaffInvitationList({ source, clock }: { source: StaffSource; clock: InvitationClock }) {
  const pages = useInventoryPages<Ready<StaffInvitationPageResult>>(source, "staffInvitations:page", "invitations");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const value = pages.state.kind === "ready" ? pages.state.value : null;
  const searching = pages.search.text ?? "";
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const found = searchProblem(text);
          setProblem(found);
          if (!found) pages.find({ text });
        }}
      >
        <label>
          Search staff invitations by name
          <input type="search" value={text} maxLength={MAX_INVENTORY_SEARCH_LENGTH} onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="row">
          <button type="submit" className="btn">Search</button>
          {searching && (
            <button type="button" className="btn" onClick={() => { setText(""); setProblem(null); pages.find({}); }}>Show all staff invitations</button>
          )}
        </div>
        {problem && <p role="alert" className="error-text small flush">{problem}</p>}
      </form>
      <p className="muted small">
        {searching
          ? `Searching every staff invitation by name "${searching}", closest match first.`
          : `Every staff invitation on the server, newest first, ${STAFF_INVENTORY_PAGE_SIZE} at a time.`}
      </p>
      <PageNav pages={pages} label="Staff invitation" count={value?.invitations.length ?? null} noun={{ one: "invitation", many: "invitations" }} searching={Boolean(searching)} />
      <PageStates state={pages.state} retry={pages.retry} noun="staff invitations" notFound="" />
      {value && (value.invitations.length === 0 ? (
        <Empty
          text={searching
            ? `No staff invitations match "${searching}". Try another name, or show all staff invitations.`
            : pages.page > 1
              ? "No staff invitations on this page. Go back to the first page."
              : "No staff invitations yet."}
        />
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
            {value.invitations.map((i) => <StaffInvitationRow key={i.invitationId} source={source} invitation={i} clock={clock} />)}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function StaffInvitationRow({ source, invitation: i, clock }: { source: StaffSource; invitation: StaffInvitationSummary; clock: InvitationClock }) {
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
