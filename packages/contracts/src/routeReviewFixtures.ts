import comparison from "../fixtures/routeReview.comparison.json" with { type: "json" };
import type { ApprovedRouteReview } from "./staff.js";

/** Fictional staff-only comparison; never a live route. */
export const routeReviewComparison: ApprovedRouteReview = comparison.currentApprovedVersion;
