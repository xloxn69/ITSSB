import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

export interface InventoryItem {
  id: string;
  label: string;
  summary: string;
  search: string;
  groups?: string[];
  detail: ReactNode;
}

/** Keep command drafts and one-time results attached while staff changes selection. */
export function Inventory({ label, items, filters = [] }: {
  label: string;
  items: InventoryItem[];
  filters?: { value: string; label: string }[];
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(() => items[0]?.id ?? null);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  // Choosing a record moves focus to its detail as soon as it is shown, in the
  // same task as the click or key press, so the next key press acts on the detail.
  const [focusRequest, setFocusRequest] = useState(0);
  useLayoutEffect(() => {
    if (focusRequest > 0) document.getElementById(`${id}-detail`)?.focus();
  }, [focusRequest, id]);
  const needle = search.trim().toLocaleLowerCase();
  const matches = items.filter(item => (!filter || item.groups?.includes(filter))
    && `${item.label} ${item.summary} ${item.search}`.toLocaleLowerCase().includes(needle));
  const selected = items.find(item => item.id === selectedId);
  const select = (itemId: string) => {
    setSelectedId(itemId);
    setFocusRequest(previous => previous + 1);
  };
  return (
    <div className="staff-inventory">
      <div className="stack staff-inventory-list" ref={list} tabIndex={-1} aria-label={`${label} list`}>
        <label>Search {label.toLowerCase()}
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {filters.length > 0 && <label>Show {label.toLowerCase()}
          <select value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">All loaded records</option>
            {filters.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>}
        <p className="muted small" role="status">{matches.length} of {items.length} loaded records match.</p>
        {matches.length === 0 ? <p>No matching loaded records. Clear the search or change the filter.</p> : (
          <ul className="staff-inventory-options" aria-label={label}>
            {matches.map(item => <li key={item.id}>
              <button type="button" aria-pressed={selectedId === item.id} aria-controls={`${id}-detail`}
                onClick={() => select(item.id)}>
                <strong>{item.label}</strong><span className="muted small">{item.summary}</span>
              </button>
            </li>)}
          </ul>
        )}
      </div>
      <section id={`${id}-detail`} className="stack staff-inventory-detail" tabIndex={-1}
        aria-label={selected ? `Selected: ${selected.label}` : `Selected ${label.toLowerCase()} record`}>
        <button type="button" className="btn staff-inventory-back" onClick={() => list.current?.focus()}>Back to {label.toLowerCase()} list</button>
        {!selected && <p>The selected record is no longer in this snapshot. Choose a record from the list.</p>}
        {selected && !matches.some(item => item.id === selected.id) && (
          <p className="muted small">The selected record does not match the current search or filter.</p>
        )}
        {items.map(item => <div key={item.id} className="staff-inventory-panel" hidden={item.id !== selectedId}>
          {item.detail}
        </div>)}
      </section>
    </div>
  );
}
