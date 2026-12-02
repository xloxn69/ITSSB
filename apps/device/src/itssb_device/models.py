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


class SchoolTransportContact(TypedDict):
    """Family contact contract mirror. The device does not make this read."""

    officeName: str
    phone: str | None
    email: str | None
    hours: str | None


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
