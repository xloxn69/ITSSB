import type { ListStaffAccessResult } from "./staff.js";

/** Staff-only fictional directory; neither Python nor Swift consumes it. */
export const staffAccessReady: ListStaffAccessResult = {
  schemaVersion: 1, status: "ready", serverNowMs: 1795609085000,
  members: [
    { userId: "demo_staff_riley", displayName: "Riley Staff", access: "active", capability: "all_staff_operations", isCurrentUser: true, lastChange: null },
    { userId: "demo_staff_casey", displayName: "Casey Staff", access: "inactive", capability: "all_staff_operations", isCurrentUser: false,
      lastChange: { access: "inactive", actorName: "Riley Staff", atMs: 1795609000000, reason: "Assignment ended", source: "staff_web" } },
  ],
};
