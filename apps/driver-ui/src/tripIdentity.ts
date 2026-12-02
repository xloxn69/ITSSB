import type { StartedTripIdentity } from "@itssb/contracts";

export function tripCaption(trip: { tripIdentity?: StartedTripIdentity } | null | undefined): string {
  if (!trip) return "No active trip";
  const identity = trip.tripIdentity;
  if (!identity) return "Trip name unavailable";

  const direction = identity.direction === "to_school" ? "To school"
    : identity.direction === "from_school" ? "From school" : "Direction unavailable";
  const service = new Date(`${identity.serviceDate}T00:00:00Z`);
  const date = Number.isNaN(service.getTime()) ? identity.serviceDate
    : service.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  let time: string | null = null;
  try {
    time = new Date(identity.startedAtMs).toLocaleTimeString([], {
      hour: "numeric", minute: "2-digit", timeZone: identity.serviceTimezone,
    });
  } catch {
    // An older browser may lack this timezone. Don't substitute its local time.
  }
  return [identity.routeLabel, direction, identity.busLabel || "Bus label unavailable", date,
    time ? `Started ${time}` : "Start time unavailable"].join(" · ");
}
