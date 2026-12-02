import { TOKEN_LINK_PATHS } from "@itssb/contracts";
import { type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { CheckInPage, FamilyActions, JoinPage, LinkPage, RequestsPage, StaffInvitePage } from "./FamilyFlows";
import type { FamilySource } from "./familySource";
import { FamilyTrackingVisibility } from "./FamilyTrackingVisibility";
import { FamilyTrackDestination } from "./FamilyTrackDestination";
import { SchoolHelpPage } from "./SchoolHelp";
import type { TrackStore } from "../tracking/store";

const PAGES = ["join", "link", "checkin", "requests", "join-staff", "alert-settings", "trip-records", "help"] as const;
type Page = (typeof PAGES)[number];

/**
 * A scanned link (`/join?token=…`, `/link?token=…`, `/checkin?token=…`)
 * becomes an in-app page, and the code is removed from the address bar and
 * history at once, so it isn't left in the URL or a screenshot of it.
 */
export function takeLinkedCode(loc: Pick<Location, "pathname" | "search" | "hash">): { page: Page; code: string } | null {
  const fromPath = (Object.entries(TOKEN_LINK_PATHS) as [string, string][]).find(([, path]) => path === loc.pathname);
  const page: Page | null = loc.pathname === "/join-staff" ? "join-staff" : fromPath
    ? fromPath[0] === "route_enrollment"
      ? "join"
      : fromPath[0] === "guardian_link"
        ? "link"
        : "checkin"
    : null;
  if (!page) return null;
  const code = new URLSearchParams(loc.search).get("token") ?? "";
  return { page, code: code.slice(0, 64) };
}

function currentPage(): Page | null {
  const name = location.hash.replace(/^#\//, "").split(/[/?]/)[0] ?? "";
  return (PAGES as readonly string[]).includes(name) ? (name as Page) : null;
}

/** Family pages around tracking: join, link, check in, and request status. */
export function FamilyApp({ source, track, store }: { source: FamilySource; track: ReactNode; store?: TrackStore }) {
  const workspaceVisible = useContext(FamilyTrackingVisibility);
  const [linked] = useState(() => {
    const taken = takeLinkedCode(location);
    if (taken) history.replaceState(null, "", `/#/${taken.page}`);
    return taken;
  });
  const [page, setPage] = useState<Page | null>(() => linked?.page ?? currentPage());
  const [visited, setVisited] = useState<ReadonlySet<Page | null>>(() => new Set([page]));
  useEffect(() => {
    setVisited((previous) => previous.has(page) ? previous : new Set([...previous, page]));
  }, [page]);
  useEffect(() => {
    const onChange = () => setPage(currentPage());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const code = linked && linked.page === page ? linked.code : "";
  const canCheckIn = useSyncExternalStore(
    notify => store?.subscribe(notify) ?? (() => {}),
    () => Boolean(workspaceVisible && store?.assignmentsConfirmed && !store.connectionLost &&
      store.assignments.some(assignment => assignment.relationship === "self")),
  );
  const trackingPage = page === null || page === "alert-settings" || page === "trip-records";
  return (
    <div className="stack">
      <FamilyActions currentPage={page} canCheckIn={canCheckIn} />
      {(visited.has(null) || visited.has("alert-settings") || visited.has("trip-records")) && <div hidden={!trackingPage}>
        <FamilyTrackingVisibility value={workspaceVisible && trackingPage}>
          <FamilyTrackDestination value={page === "alert-settings" || page === "trip-records" ? page : "track"}>
            {track}
          </FamilyTrackDestination>
        </FamilyTrackingVisibility>
      </div>}
      {visited.has("join") && <div hidden={page !== "join"}>
        <JoinPage source={source} initialCode={linked?.page === "join" ? linked.code : ""} />
      </div>}
      {visited.has("link") && <div hidden={page !== "link"}>
        <LinkPage source={source} initialCode={linked?.page === "link" ? linked.code : ""} />
      </div>}
      {page === "checkin" && <CheckInPage source={source} initialCode={code} />}
      {page === "requests" && <RequestsPage source={source} />}
      {page === "help" && <SchoolHelpPage source={source} />}
      {page === "join-staff" && <StaffInvitePage source={source} initialCode={code} />}
    </div>
  );
}
