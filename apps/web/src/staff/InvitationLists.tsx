import {
  countSearchTerms,
  type InvitationListPurpose,
  type InvitationListRow,
  type InvitationPageResult,
  type InvitationScope,
  type InvitationScopesResult,
  MAX_INVENTORY_SEARCH_LENGTH,
  MAX_INVENTORY_SEARCH_TERMS,
  STAFF_INVENTORY_PAGE_SIZE,
  type StaffInvitationPageResult,
  type StaffInvitationSummary,
} from "@itssb/contracts";
import { useEffect, useState } from "react";
import { TapDropContext, TapDropped, useTapGuard } from "./EnrollmentPages";
import { DIRECTION_LABEL, dateTime, invitationState } from "./format";
import { indistinguishableRecords, lookAlikeNotes, scopeDetail, studentDetail } from "./invitationIdentity";
import type { StaffSource } from "./source";
import { Empty, Notice, Outcome, type Ready, useMutation } from "./ui";
import { type InventoryPage, type InventoryPages, type PageState, useInventoryPages } from "./useInventoryPages";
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
  route_enrollment: {
    list: "route", subject: "route", subjects: "routes", choose: "Choose a route above to see its invitations.",
    empty: "Enter a route's name to find its invitations, or show all route invitations.",
  },
  guardian_link: {
    list: "guardian", subject: "student", subjects: "students", choose: "Choose a student above to see their invitations.",
    empty: "Enter a student's name to find their invitations, or show all guardian invitations.",
  },
} as const;

/** A name search staff submitted: its text, which submission it was, and why it can't run, if so. */
interface Finding { text: string; attempt: number; problem: string | null }

/** Where a student record opens, on its own Students page. */
const recordHref = (studentId: string) => `#/staff/students/${encodeURIComponent(studentId)}`;

/**
 * Issued route or guardian invitations. With no search, every invitation of
 * the kind, newest first. A name search, even an empty or refused one, drops
 * any earlier choice at once and lists nothing to act on until staff choose
 * one of its matches, each shown with what tells it from others of the same
 * name. A tap on a match whose details changed under it does nothing and says
 * so. Changing the kind, the search or the choice starts at the first page.
 */
export function IssuedInvitations({ source, clock }: { source: StaffSource; clock: InvitationClock }) {
  const [purpose, setPurpose] = useState<InvitationListPurpose>("route_enrollment");
  const [scope, setScope] = useState<InvitationScope | null>(null);
  const [text, setText] = useState("");
  const [finding, setFinding] = useState<Finding | null>(null);
  const tap = useTapGuard();
  const kind = KIND[purpose];
  const reset = () => { setScope(null); setText(""); setFinding(null); };
  const detail = scope ? scopeDetail(scope) : null;
  return (
    <TapDropContext.Provider value={tap.dropped}>
    <div className="stack" data-tap-guard={tap.guard} onClickCapture={tap.onClickCapture}>
      <TapDropped at="page" />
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
          const trimmed = text.trim();
          // A new search, even one that can't run, drops the earlier choice at once.
          setScope(null);
          setFinding((previous) => ({ text: trimmed, attempt: (previous?.attempt ?? 0) + 1, problem: trimmed ? searchProblem(trimmed) : kind.empty }));
        }}
      >
        <label>
          Find a {kind.subject} by name
          <input type="search" value={text} maxLength={MAX_INVENTORY_SEARCH_LENGTH} onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="row">
          <button type="submit" className="btn">Find {kind.subject}</button>
          {(scope || finding) && (
            <button type="button" className="btn" onClick={reset}>Show all {kind.list} invitations</button>
          )}
        </div>
        {finding?.problem && <p role="alert" className="error-text small flush">{finding.problem}</p>}
      </form>
      {finding && !finding.problem && (
        <ScopeMatches key={`${purpose}:${finding.text}:${finding.attempt}`} source={source} purpose={purpose} text={finding.text} chosen={scope} onChoose={setScope} />
      )}
      {(scope || !finding) && (
        <>
          <p className="muted small">
            {scope
              ? `Invitations for ${scope.label}${detail ? ` · ${detail}` : ""}, newest first.`
              : `Every ${kind.list} invitation on the server, newest first, ${STAFF_INVENTORY_PAGE_SIZE} at a time.`}
          </p>
          <InvitationPage key={`${purpose}:${scope?.scopeId ?? "all"}`} source={source} clock={clock} purpose={purpose} scope={scope} />
        </>
      )}
    </div>
    </TapDropContext.Provider>
  );
}

/** Paging for the matches of one name search, labelled apart from the invitation pages. */
function MatchNav({ pages, count }: { pages: InventoryPages<Ready<InvitationScopesResult>>; count: number }) {
  const value = pages.state.kind === "ready" ? pages.state.value : null;
  return (
    <>
      <nav className="row" aria-label="Match pages">
        <button type="button" className="btn" disabled={pages.page === 1} onClick={pages.previous}>Previous matches</button>
        <button type="button" className="btn" disabled={!value?.nextCursor} onClick={pages.next}>Next matches</button>
        {pages.page > 1 && <button type="button" className="btn" onClick={pages.first}>First matches</button>}
      </nav>
      <p className="muted small" role="status">
        Matches page {pages.page} · {count} {count === 1 ? "match" : "matches"} on this page · {value?.nextCursor ? "More matches available" : "No more matches returned"}.
      </p>
    </>
  );
}

/** The routes or students matching a name search, a page at a time; each answer belongs to its kind, text and page. */
function ScopeMatches({ source, purpose, text, chosen, onChoose }: {
  source: StaffSource;
  purpose: InvitationListPurpose;
  text: string;
  chosen: InvitationScope | null;
  onChoose: (scope: InvitationScope) => void;
}) {
  const pages = useInventoryPages<Ready<InvitationScopesResult>>(source, "enrollment:invitationScopes", "scopes", { purpose, text });
  const { state } = pages;
  const kind = KIND[purpose];
  if (state.kind === "loading") return <p className="muted small" aria-busy="true">Finding {kind.subjects}…</p>;
  if (state.kind === "refused") return <p role="alert" className="error-text small">{state.message} Change the search.</p>;
  if (state.kind === "access_unavailable" || state.kind === "not_found") return <PageStates state={state} retry={pages.retry} noun={kind.subjects} notFound="" />;
  if (state.kind === "failed") {
    return (
      <div className="row">
        <p className="error-text small flush">Couldn&apos;t search {kind.subjects}. Nothing is assumed.</p>
        <button type="button" className="btn" onClick={pages.retry}>Retry search</button>
      </div>
    );
  }
  const { scopes, nextCursor } = state.value;
  const paged = pages.page > 1 || nextCursor !== null;
  if (scopes.length === 0 && !paged) return <p className="muted small">No {kind.subject} matches &quot;{text}&quot;. Try another name.</p>;
  return (
    <div className="stack" style={{ gap: "var(--space-xs)" }} data-tap-anchor="invitation-matches">
      <ChosenStaysCurrent scopes={scopes} chosen={chosen} onChoose={onChoose} />
      {paged && <MatchNav pages={pages} count={scopes.length} />}
      <TapDropped at="invitation-matches" />
      <ul className="staff-inventory-options" aria-label={`Matching ${kind.subjects}`}>
        {scopes.map((s) => {
          const detail = scopeDetail(s) ?? (purpose === "guardian_link" ? "Student details not loaded" : "Route");
          // What staff see on the match is part of what they press: if it changes under the press, the tap is dropped.
          return (
            <li key={s.scopeId}>
              <button type="button" aria-pressed={chosen?.scopeId === s.scopeId} data-press={JSON.stringify([s.scopeId, s.label, detail])} onClick={() => onChoose(s)}>
                <strong>{s.label}</strong>
                <span className="muted small">{detail}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {lookAlikeNotes(scopes, purpose, paged).map((note) => (
        <div key={note.text} className="stack" style={{ gap: "var(--space-xs)" }}>
          <p className="small flush" role="note">{note.text}</p>
          {note.records.length > 0 && (
            <ul className="staff-record-links small" aria-label={`Records named ${note.name}`}>
              {note.records.map((studentId, k) => <li key={studentId}><a href={recordHref(studentId)}>Open record {k + 1}</a></li>)}
            </ul>
          )}
        </div>
      ))}
      {!chosen && <p className="muted small flush">{kind.choose}</p>}
    </div>
  );
}

/** The chosen match's newest details, so the list heading never keeps ones a live update replaced. */
function ChosenStaysCurrent({ scopes, chosen, onChoose }: {
  scopes: InvitationScope[];
  chosen: InvitationScope | null;
  onChoose: (scope: InvitationScope) => void;
}) {
  const latest = chosen ? scopes.find((s) => s.scopeId === chosen.scopeId) : undefined;
  const changed = latest !== undefined && JSON.stringify(latest) !== JSON.stringify(chosen);
  useEffect(() => { if (changed && latest) onChoose(latest); }, [changed, latest, onChoose]);
  return null;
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

function InvitationRow({ source, invitation: i, clock }: { source: StaffSource; invitation: InvitationListRow; clock: InvitationClock }) {
  const { busy, outcome, run } = useMutation(source);
  const name = i.routeLabel ?? i.studentDisplayName;
  const detail = i.student ? studentDetail(i.student) : i.routeDirection ? DIRECTION_LABEL[i.routeDirection] : null;
  // Another record looks exactly the same, even by reference: staff open each record instead of revoking here.
  const blocked = i.student ? indistinguishableRecords(i.student) : [];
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
      <td data-label="For"><div>
        <span>{name ?? "—"}</span>
        {detail && <div className="muted small">{detail}</div>}
      </div></td>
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
        {live && blocked.length > 0 && (
          <div className="stack small" style={{ gap: "var(--space-xs)" }}>
            <p className="flush">Revoke is blocked: another record looks the same here, even its record reference. Open each record to check.</p>
            {blocked.map((studentId, k) => (
              <a key={studentId} href={recordHref(studentId)}>
                {k === 0 ? "Open this invitation's record" : blocked.length === 2 ? "Open the other record" : `Open other record ${k}`}
              </a>
            ))}
          </div>
        )}
        {live && blocked.length === 0 && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              const subject = name ? ` for ${name}${detail ? ` (${detail})` : ""}` : "";
              if (window.confirm(`Revoke this invitation${subject}? Anyone holding it can no longer use it.`)) {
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
