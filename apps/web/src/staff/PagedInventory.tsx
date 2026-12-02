import { countSearchTerms, MAX_INVENTORY_SEARCH_LENGTH, MAX_INVENTORY_SEARCH_TERMS, STAFF_INVENTORY_PAGE_SIZE } from "@itssb/contracts";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { dateTime } from "./format";
import type { InventoryPage, InventoryPages } from "./useInventoryPages";
import { Notice } from "./ui";

/**
 * One row of a page. `record` is the data its detail panel shows; a panel kept
 * open off its page keeps its last record, but is always drawn by the current
 * `detail`, so choices it offers (such as a replacement bus) stay current.
 */
export interface PagedItem<R> {
  id: string;
  label: string;
  summary: string;
  groups?: string[];
  record: R;
}

type Option = { value: string; label: string };

/**
 * A server-paged inventory with one selected detail (docs/12 §3). Search runs
 * on the server across every record; filters apply only to the page shown.
 * Every record staff opened keeps its detail panel, with its drafts and
 * one-time results, across page changes, searches, reloads of a page and
 * live updates. Only the selected panel is shown. When staff access ends,
 * every panel is dropped.
 */
export function PagedInventory<T extends InventoryPage, R>({ label, noun, order, inventory, items, detail, fields, filters = [], emptyText }: {
  label: string;
  noun: { one: string; many: string };
  /** How an unsearched listing is ordered, for the hint ("device-name order"). */
  order: string;
  inventory: InventoryPages<T>;
  /** The rows of the page shown; empty unless the page is ready. */
  items: PagedItem<R>[];
  /** Draws a record's panel; `visible` is true while it is the selected, shown panel. */
  detail: (record: R, visible: boolean) => ReactNode;
  /** Which name a search matches, when there is a choice. */
  fields?: Option[];
  filters?: Option[];
  emptyText: string;
}) {
  const { state, page, search } = inventory;
  const [text, setText] = useState(search.text ?? "");
  const [field, setField] = useState(search.field ?? fields?.[0]?.value ?? "");
  const [filter, setFilter] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [opened, setOpened] = useState<string[]>([]);
  /** Each opened record as last received, and when this browser received it. */
  const lastSeen = useRef(new Map<string, { item: PagedItem<R>; receivedAtWallMs: number }>());
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // Activating a record moves focus to its detail as soon as it is shown, in the
  // same task as the click, so it never lands after staff have moved on.
  const [focusRequest, setFocusRequest] = useState(0);
  useLayoutEffect(() => {
    if (focusRequest > 0) document.getElementById(`${id}-detail`)?.focus();
  }, [focusRequest, id]);

  const ready = state.kind === "ready";
  if (state.kind === "access_unavailable" && (selectedId !== null || opened.length > 0)) {
    // Staff access ended: drop every panel, with its drafts and one-time results.
    lastSeen.current.clear();
    setSelectedId(null);
    setOpened([]);
  }
  const first = items[0];
  if (ready && selectedId === null && first) {
    // Open the first record, as before, so a detail is in view.
    setSelectedId(first.id);
    setOpened((previous) => (previous.includes(first.id) ? previous : [...previous, first.id]));
  }
  // Remember each opened record as last received, so it stays open off its page.
  for (const item of items) {
    if (item.id === selectedId || opened.includes(item.id)) lastSeen.current.set(item.id, { item, receivedAtWallMs: inventory.receivedAtWallMs });
  }

  if (state.kind === "access_unavailable") {
    return state.reason === "unauthenticated" ? (
      <Notice title="Signed out" detail="Sign in again with a staff account." />
    ) : (
      <Notice title="Staff access needed" detail="This account isn't a staff account. Ask an administrator for access." />
    );
  }

  const select = (itemId: string) => {
    setSelectedId(itemId);
    setOpened((previous) => (previous.includes(itemId) ? previous : [...previous, itemId]));
    setFocusRequest((previous) => previous + 1);
  };
  const value = ready ? state.value : null;
  const count = items.length;
  const matches = items.filter((item) => !filter || item.groups?.includes(filter));
  const onPage = items.some((item) => item.id === selectedId);
  const kept = selectedId === null ? undefined : lastSeen.current.get(selectedId);
  const selected = selectedId === null ? undefined : (items.find((item) => item.id === selectedId) ?? kept?.item);
  const fieldLabel = fields?.find((option) => option.value === (search.field ?? fields[0]?.value))?.label.toLowerCase() ?? "name";
  const searching = search.text ? `${fieldLabel} "${search.text}"` : null;
  const kind = count === 1 ? noun.one : noun.many;
  return (
    <div className="staff-inventory">
      <div className="stack staff-inventory-list" ref={list} tabIndex={-1} aria-label={`${label} list`}>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            // Only send a search the server can run; say what to change instead.
            const trimmed = text.trim();
            const terms = countSearchTerms(trimmed);
            if (trimmed && terms === 0) return setProblem("Search with letters or numbers.");
            if (terms > MAX_INVENTORY_SEARCH_TERMS) return setProblem(`Use at most ${MAX_INVENTORY_SEARCH_TERMS} words in a search.`);
            setProblem(null);
            inventory.find({ text, ...(fields ? { field } : {}) });
          }}
        >
          <div className="row">
            <label style={{ flex: "2 1 12rem" }}>
              Search {label.toLowerCase()}
              <input type="search" value={text} maxLength={MAX_INVENTORY_SEARCH_LENGTH} onChange={(event) => setText(event.target.value)} />
            </label>
            {fields && (
              <label style={{ flex: "1 1 8rem" }}>
                Search by
                <select value={field} onChange={(event) => setField(event.target.value)}>
                  {fields.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
            )}
          </div>
          <div className="row">
            <button type="submit" className="btn">Search</button>
            {search.text && (
              <button type="button" className="btn" onClick={() => { setText(""); setProblem(null); inventory.find({}); }}>
                Show all {noun.many}
              </button>
            )}
          </div>
          {problem && <p role="alert" className="error-text small flush">{problem}</p>}
        </form>
        <p className="muted small">
          {searching
            ? `Searching every ${noun.one} on the server by ${searching}, closest match first.`
            : `Every ${noun.one} on the server, ${STAFF_INVENTORY_PAGE_SIZE} at a time in ${order}.`}
        </p>
        <nav className="row" aria-label={`${label} pages`}>
          <button type="button" className="btn" disabled={page === 1} onClick={inventory.previous}>Previous page</button>
          <button type="button" className="btn" disabled={!value?.nextCursor} onClick={inventory.next}>Next page</button>
          {page > 1 && <button type="button" className="btn" onClick={inventory.first}>First page</button>}
        </nav>
        {value && (
          <p className="muted small" role="status">
            {searching
              ? `Page ${page} · ${count} ${count === 1 ? "match" : "matches"} on this page · ${value.nextCursor ? "More matches available" : "No more matches returned"}.`
              : `Page ${page} · ${count} ${kind} on this page · ${value.nextCursor ? "More available" : "End of results"}. Not a total count.`}
          </p>
        )}
        {state.kind === "loading" && <p className="muted" aria-busy="true">Loading {noun.many}…</p>}
        {state.kind === "refused" && (
          <p role="alert" className="error-text">
            {state.message} Change the search, or show all {noun.many}.
          </p>
        )}
        {(state.kind === "failed" || state.kind === "not_found") && (
          <>
            <Notice
              title="Something went wrong"
              detail={`Couldn't load this page of ${noun.many}. Nothing shown here is assumed. Check your connection, then retry.`}
            />
            <button type="button" className="btn" onClick={inventory.retry} style={{ alignSelf: "flex-start" }}>Retry</button>
          </>
        )}
        {value && count === 0 && (
          <p className="muted">
            {searching
              ? `No ${noun.many} match ${searching}. Try another name, or show all ${noun.many}.`
              : page > 1
                ? `No ${noun.many} on this page. Go back to the first page.`
                : emptyText}
          </p>
        )}
        {value && count > 0 && filters.length > 0 && (
          <label>
            Show {noun.many} on this page
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="">All {noun.many} on this page</option>
              {filters.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        )}
        {value && count > 0 && filter && (
          <p className="muted small" role="status">{matches.length} of {count} {kind} on this page match.</p>
        )}
        {value && count > 0 && (matches.length === 0 ? (
          <p>No {noun.many} on this page match this filter. Change the filter or the page.</p>
        ) : (
          <ul className="staff-inventory-options" aria-label={label}>
            {matches.map((item) => (
              <li key={item.id}>
                <button type="button" aria-pressed={selectedId === item.id} aria-controls={`${id}-detail`} onClick={() => select(item.id)}>
                  <strong>{item.label}</strong>
                  <span className="muted small">{item.summary}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
      </div>
      <section
        id={`${id}-detail`}
        className="stack staff-inventory-detail"
        tabIndex={-1}
        aria-label={selected ? `Selected: ${selected.label}` : `Selected ${noun.one} record`}
      >
        {ready && selected && (
          <button type="button" className="btn staff-inventory-back" onClick={() => list.current?.focus()}>
            Back to {label.toLowerCase()} list
          </button>
        )}
        {ready && selected && !onPage && (
          <p className="muted small">
            Not on this page. Shown as received at {dateTime(kept?.receivedAtWallMs ?? null)}; go back to its page or search
            for it to see it updated.
          </p>
        )}
        {ready && selected && onPage && filter && !matches.some((item) => item.id === selected.id) && (
          <p className="muted small">The selected {noun.one} does not match the current filter.</p>
        )}
        {opened.map((openedId) => {
          const item = items.find((x) => x.id === openedId) ?? lastSeen.current.get(openedId)?.item;
          const visible = ready && openedId === selectedId;
          return item ? (
            <div key={openedId} className="staff-inventory-panel" hidden={!visible}>
              {detail(item.record, visible)}
            </div>
          ) : null;
        })}
      </section>
    </div>
  );
}
