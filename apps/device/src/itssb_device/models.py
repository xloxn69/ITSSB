"""Internal models. Wire field names follow docs/08_DATA_CONTRACTS_AND_API.md.

Family enrollment relationship/account fields and staff student search are not
consumed by the Pi. Only school-approved assignments enter its roster; enrollment
intent never changes driver authority or authorizes a student QR claim.
Family tracking's optional studentId/direction grouping is not decoded here;
the device roster continues to identify students and assignments separately.
Family tracking also carries optional school stop instructions. They are display
guidance for families, not driver navigation or authority, and are not decoded here.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal, NotRequired, TypedDict

FixMode = Literal[2, 3]


class AssignmentCheckInArgs(TypedDict):
    """Arguments for a family check-in read, which the Pi does not call."""

    assignmentId: str
    readKey: NotRequired[str]


class FamilyTripReceiptsArgs(AssignmentCheckInArgs):
    cursor: NotRequired[str]


class FamilyAssignmentLabels(TypedDict):
    """Family tracking display fields. The Pi does not use this response."""

    studentDisplayName: str
    familyLabel: NotRequired[str]


class ReviewedAssignmentStop(TypedDict):
    """Staff route-review contract mirror. The device does not submit approvals."""

    assignmentId: str
    stopId: str


class MyRouteArgs(TypedDict):
    """Family route query arguments. The Pi does not call this query."""

    assignmentId: str
    readKey: NotRequired[str]


class SchoolTransportContact(TypedDict):
    """Family contact contract mirror. The device does not make this read."""

    officeName: str
    phone: str | None
    email: str | None
    hours: str | None


class StartedTripIdentity(TypedDict):
    """Driver display context from the school's exact accepted start receipt."""

    routeVersionId: str
    routeLabel: str
    direction: Literal["to_school", "from_school"] | None
    busLabel: str | None
    serviceDate: str
    serviceTimezone: str
    startedAtMs: int


class EnrollmentRequestDirection(TypedDict):
    """Family request direction fields. The Pi does not use these to authorize a roster."""

    direction: Literal["to_school", "from_school"]
    requestedDirection: NotRequired[Literal["to_school", "from_school"]]


class StaffRunHistoryEvent(TypedDict, total=False):
    """Staff history mirror for optional replacement selection evidence."""

    replacementSelected: bool


class StaffTripCapturedRider(TypedDict):
    studentDisplayName: str
    stopLabel: str


class StaffTripAttendanceRecord(TypedDict):
    checkInId: str
    status: Literal["boarded", "not_boarded"]
    source: Literal["student_qr_claim", "staff_recorded", "staff_correction"]
    recordedAtMs: int
    receivedAtMs: int


class StaffTripStudentAttendance(TypedDict):
    roster: StaffTripCapturedRider | None
    checkIn: StaffTripAttendanceRecord | None


class StaffTripHistoryTiming(TypedDict, total=False):
    """Additive staff history fields; the Pi does not make this read."""

    serviceDate: str
    startedAtMs: float | None
    startCapturedAtMs: int
    history: list[StaffRunHistoryEvent]
    studentAttendance: StaffTripStudentAttendance
    receivedAtMs: float
    busLabelAtAcceptance: str | None
    routeVersionId: str
    deviceId: str
    direction: Literal["to_school", "from_school"]


class StaffTripRouteChoice(TypedDict):
    """Approved version for the staff trip history filter; the Pi does not request it."""

    routeVersionId: str
    label: str
    terminalStopLabel: NotRequired[str]
    direction: NotRequired[Literal["to_school", "from_school"]]
    versionNumber: NotRequired[int]


class StaffTripBusChoice(TypedDict):
    label: str


@dataclass(frozen=True, slots=True)
class Fix:
    """A usable GPS fix, not yet tied to a run."""

    captured_at_ms: int
    latitude: float
    longitude: float
    speed_mps: float | None
    heading_degrees: float | None
    horizontal_accuracy_m: float | None
    fix_mode: FixMode


@dataclass(frozen=True, slots=True)
class TelemetryEvent:
    """One selected observation, persisted before upload. Immutable once created."""

    event_id: str
    boot_id: str
    sequence: int
    run_sequence: int
    run_id: str
    fix: Fix

    def to_wire(self) -> dict[str, Any]:
        f = asdict(self.fix)
        return {
            "eventId": self.event_id,
            "bootId": self.boot_id,
            "sequence": self.sequence,
            "runSequence": self.run_sequence,
            "runId": self.run_id,
            "capturedAtMs": f["captured_at_ms"],
            "latitude": f["latitude"],
            "longitude": f["longitude"],
            # Nullable fields are sent explicitly as null, never omitted.
            "speedMps": f["speed_mps"],
            "headingDegrees": f["heading_degrees"],
            "horizontalAccuracyM": f["horizontal_accuracy_m"],
            "fixMode": f["fix_mode"],
        }


class AssignedStopChange(TypedDict):
    """Optional stop-change detail on the family route wire response."""

    previousStopLabel: str
    effectiveAtMs: int


class ServiceNotice(TypedDict):
    """School-wide family notice wire shape; the Pi does not create these notices."""

    serviceDate: str
    timezone: NotRequired[str]
    status: Literal["no_service", "late_start"]
    lateStartMinutes: int | None
    notice: str
    validUntilMs: int


class FamilyAssignedStop(TypedDict):
    """Read-only family tracking shape; not consumed as device navigation or authority."""

    stopId: str
    label: str
    latitude: float
    longitude: float
    instructions: NotRequired[str]
    status: NotRequired[Literal["upcoming", "at_stop", "passed", "unknown"]]


class TripUpdateSummary(TypedDict):
    """Family-only historical fact (docs/08 §9.3); never a Pi position or ETA."""

    alertId: str
    type: Literal["trip_cancelled", "replacement_started"]
    serviceDate: NotRequired[str]
    serviceTimezone: NotRequired[str]
    assignmentId: str
    runId: str
    createdAtMs: int


class NotificationPreference(TypedDict):
    """Family-only preference; an older writer omits and preserves trip updates."""

    assignmentId: str
    approachingEnabled: bool
    approachingMinutes: int
    updatedAtMs: int | None
    tripUpdatesEnabled: NotRequired[bool]


class NotificationTapPayload(TypedDict):
    """Generic APNs routing metadata. The Pi never sends or receives pushes."""

    type: Literal["approaching", "trip_update"]
    assignmentId: str
