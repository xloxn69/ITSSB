import type { StartedTripIdentity } from "@itssb/contracts";

export function tripCaption(trip: { tripIdentity?: StartedTripIdentity } | null | undefined): string {
  if (!trip) return "No active trip";
  const identity = trip.tripIdentity;
  if (!identity) return "Trip name unavailable";

  const direction = identity.direction === "to_school" ? "To school"
    : identity.direction === "from_school" ? "From school" : "Direction unavailable";
  const service = new Date(`${identity.serviceDate}T00:00:00Z`);
  const dateStyle = { month: "short", day: "numeric", year: "numeric" } as const;
  const date = Number.isNaN(service.getTime()) ? identity.serviceDate
    : service.toLocaleDateString([], { ...dateStyle, timeZone: "UTC" });
  let start = "Start time unavailable";
  try {
    const startedAt = new Date(identity.startedAtMs);
    const timeZone = identity.serviceTimezone;
    const startedDate = startedAt.toLocaleDateString([], { ...dateStyle, timeZone });
    const time = startedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone });
    start = startedDate === date ? `Started ${time}` : `Started ${startedDate} at ${time}`;
  } catch {
    // An older browser may lack this timezone. Don't substitute its local time.
  }
  return [identity.routeLabel, direction, identity.busLabel || "Bus label unavailable",
    `Service date ${date}`, start].join(" · ");
}
