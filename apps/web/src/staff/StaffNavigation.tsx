import { type ReactNode, useRef, useState } from "react";

const groups: readonly { label: string; links: readonly (readonly [string, string])[] }[] = [
  { label: "Overview", links: [["overview", "Overview"]] },
  { label: "Trips", links: [["attendance", "Attendance & trips"], ["calendar", "Service calendar"]] },
  { label: "People", links: [["students", "Students"], ["enrollment", "Enrollment"], ["guardians", "Guardian links"], ["invitations", "Invitations"], ["drivers", "Drivers"]] },
  { label: "Routes", links: [["routes", "Routes"], ["review", "Route review"]] },
  { label: "Administration", links: [["devices", "Buses & devices"], ["team", "Staff"], ["diagnostics", "Diagnostics"], ["audit", "Audit"]] },
] as const;

/** The same labelled destinations form a rail on desktop and a disclosure on phones. */
export function StaffNavigation({ page, children }: { page: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const current = groups.flatMap(group => group.links).find(([key]) => key === page)?.[1] ?? "Staff workspace";
  return <div className="staff-workspace">
    <aside className="staff-navigation">
      <button ref={toggle} type="button" className="btn staff-menu-toggle" aria-controls="staff-sections"
        aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span>Sections</span><span>{current} {open ? "−" : "+"}</span>
      </button>
      <nav id="staff-sections" className={`staff-sections${open ? " is-open" : ""}`} aria-label="Staff sections"
        onKeyDown={event => {
          if (event.key === "Escape" && open) { setOpen(false); toggle.current?.focus(); }
        }}>
        {groups.map(group => <div key={group.label} className="staff-nav-group" role="group" aria-label={group.label}>
          {group.label !== "Overview" && <p className="staff-nav-label small muted">{group.label}</p>}
          {group.links.map(([key, label]) => <a key={key} href={`#/staff/${key}`}
            aria-current={page === key ? "page" : undefined}
            onClick={event => {
              if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && open) {
                setOpen(false); content.current?.focus();
              }
            }}>{label}</a>)}
        </div>)}
      </nav>
    </aside>
    <div ref={content} className="staff-content stack" tabIndex={-1}>{children}</div>
  </div>;
}
