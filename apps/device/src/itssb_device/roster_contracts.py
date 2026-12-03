"""Wire models for the driver-screen student features (docs/08 §9.2).

`POST /device/v1/qr-codes`, `/roster` and `/roster-actions` all carry the
driver operating grant. A roster action is persisted on the Pi with its
`request_id` and `captured_at_ms` before it is sent, shown as "pending sync"
until a result arrives, and retried with the same identity. The backend
rechecks authority at acceptance; a queued action is never assumed accepted.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, NotRequired, TypedDict

AttendanceStatus = Literal["boarded", "not_boarded"]
CheckInSource = Literal["student_qr_claim", "staff_recorded", "staff_correction"]
ActionType = Literal["recordAttendance", "correctAttendance", "setSeatNote", "removeAssignment"]
ResultStatus = Literal["accepted", "already_recorded", "superseded", "rejected"]

# Final outcomes. Anything else (no response, 5xx) leaves the action pending.
FINAL_SUCCESS: frozenset[str] = frozenset({"accepted", "already_recorded", "superseded"})


@dataclass(frozen=True, slots=True)
class CheckInRecord:
    check_in_id: str
    status: AttendanceStatus
    source: CheckInSource
    recorded_at_ms: int
    received_at_ms: int
    original_recorded_at_ms: int | None = None

    @staticmethod
    def from_wire(d: dict[str, Any]) -> CheckInRecord:
        return CheckInRecord(
            check_in_id=str(d["checkInId"]),
            status=d["status"],
            source=d["source"],
            recorded_at_ms=int(d["recordedAtMs"]),
            received_at_ms=int(d["receivedAtMs"]),
            original_recorded_at_ms=(
                int(d["originalRecordedAtMs"]) if "originalRecordedAtMs" in d else None
            ),
        )


@dataclass(frozen=True, slots=True)
class RosterStudent:
    assignment_id: str
    student_display_name: str
    stop_id: str
    stop_label: str
    stop_sequence: int
    seat_label: str | None
    driver_note: str | None
    check_in: CheckInRecord | None

    @staticmethod
    def from_wire(d: dict[str, Any]) -> RosterStudent:
        c = d["checkIn"]
        return RosterStudent(
            assignment_id=str(d["assignmentId"]),
            student_display_name=str(d["studentDisplayName"]),
            stop_id=str(d["stopId"]),
            stop_label=str(d["stopLabel"]),
            stop_sequence=int(d["stopSequence"]),
            seat_label=d["seatLabel"],
            driver_note=d["driverNote"],
            check_in=CheckInRecord.from_wire(c) if c is not None else None,
        )


@dataclass(frozen=True, slots=True)
class RosterStop:
    """One approved stop of the run's route version (docs/05 D14)."""

    stop_id: str
    label: str
    sequence: int
    latitude: float
    longitude: float

    @staticmethod
    def from_wire(d: dict[str, Any]) -> RosterStop:
        lat, lon = float(d["latitude"]), float(d["longitude"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("stop coordinates")
        return RosterStop(str(d["stopId"]), str(d["label"]), int(d["sequence"]), lat, lon)


class DeviceRouteMap(TypedDict):
    busLabel: str
    routeLabel: str
    path: list[dict[str, float]]
    nextStopId: str | None
    eta: dict[str, Any] | None
    progressCapturedAtMs: NotRequired[int | None]


@dataclass(frozen=True, slots=True)
class Roster:
    run_id: str
    route_version_id: str
    students: tuple[RosterStudent, ...]
    server_now_ms: int
    # Optional on the wire: an older server sends none.
    stops: tuple[RosterStop, ...] = ()
    route_map: DeviceRouteMap | None = None

    @staticmethod
    def from_wire(d: dict[str, Any]) -> Roster:
        return Roster(
            run_id=str(d["runId"]),
            route_version_id=str(d["routeVersionId"]),
            students=tuple(RosterStudent.from_wire(s) for s in d["students"]),
            server_now_ms=int(d["serverNowMs"]),
            stops=tuple(RosterStop.from_wire(s) for s in d.get("stops") or ()),
            route_map=d.get("routeMap"),
        )


@dataclass(frozen=True, slots=True)
class RouteRoster:
    route_version_id: str
    route_label: str
    direction: str | None
    server_now_ms: int
    authorized_until_ms: int

    @staticmethod
    def from_wire(d: dict[str, Any]) -> RouteRoster:
        if d["direction"] not in (None, "to_school", "from_school") or not isinstance(
            d["students"], list
        ):
            raise ValueError("route roster")
        for student in d["students"]:
            RosterStudent.from_wire({**student, "checkIn": None})
        for stop in d["stops"]:
            RosterStop.from_wire(stop)
        return RouteRoster(
            str(d["routeVersionId"]),
            str(d["routeLabel"]),
            d["direction"],
            int(d["serverNowMs"]),
            int(d["authorizedUntilMs"]),
        )


@dataclass(frozen=True, slots=True)
class QrCode:
    purpose: Literal["trip_check_in", "route_enrollment"]
    token: str
    link_path: str
    expires_at_ms: int
    server_now_ms: int

    @staticmethod
    def from_wire(d: dict[str, Any]) -> QrCode:
        return QrCode(
            purpose=d["purpose"],
            token=str(d["token"]),
            link_path=str(d["linkPath"]),
            expires_at_ms=int(d["expiresAtMs"]),
            server_now_ms=int(d["serverNowMs"]),
        )


@dataclass(frozen=True, slots=True)
class RosterAction:
    """One driver action. `fields` holds the type-specific wire fields."""

    request_id: str
    type: ActionType
    captured_at_ms: int
    assignment_id: str
    fields: tuple[tuple[str, Any], ...] = ()
    expected_current_check_in_id: str | None = None

    def to_wire(self, driver_operating_grant: str) -> dict[str, Any]:
        body: dict[str, Any] = {
            "schemaVersion": 1,
            "requestId": self.request_id,
            "driverOperatingGrant": driver_operating_grant,
            "capturedAtMs": self.captured_at_ms,
            "type": self.type,
            "assignmentId": self.assignment_id,
        }
        body.update(dict(self.fields))
        if self.expected_current_check_in_id is not None:
            body["expectedCurrentCheckInId"] = self.expected_current_check_in_id
        return body


@dataclass(frozen=True, slots=True)
class RosterActionResult:
    request_id: str
    status: ResultStatus
    check_in: CheckInRecord | None
    code: str | None
    message: str | None

    @property
    def is_final(self) -> bool:
        return self.status in FINAL_SUCCESS or self.status == "rejected"

    @staticmethod
    def from_wire(d: dict[str, Any]) -> RosterActionResult:
        c = d.get("checkIn")
        return RosterActionResult(
            request_id=str(d["requestId"]),
            status=d["status"],
            check_in=CheckInRecord.from_wire(c) if c else None,
            code=d.get("code"),
            message=d.get("message"),
        )


@dataclass(frozen=True, slots=True)
class FamilyTripReceipt:
    """Read-only shared family contract; the Pi does not request this endpoint."""

    run_id: str
    route_label: str
    student_display_name: str
    stop_label: str
    state: str
    roster_captured_at_ms: int
    started_at_ms: int | None
    ended_at_ms: int | None
    check_in: CheckInRecord | None

    @staticmethod
    def from_wire(d: dict[str, Any]) -> FamilyTripReceipt:
        record = d["checkIn"]
        return FamilyTripReceipt(
            str(d["runId"]),
            str(d["routeLabel"]),
            str(d["studentDisplayName"]),
            str(d["stopLabel"]),
            d["state"],
            int(d["rosterCapturedAtMs"]),
            int(d["startedAtMs"]) if d["startedAtMs"] is not None else None,
            int(d["endedAtMs"]) if d["endedAtMs"] is not None else None,
            CheckInRecord.from_wire(record) if record is not None else None,
        )


@dataclass(frozen=True, slots=True)
class FamilyTripReceipts:
    assignment_id: str
    receipts: tuple[FamilyTripReceipt, ...]
    next_cursor: str | None
    server_now_ms: int

    @staticmethod
    def from_wire(d: dict[str, Any]) -> FamilyTripReceipts:
        if d["schemaVersion"] != 1 or d["status"] != "ready":
            raise ValueError("family trip receipts")
        return FamilyTripReceipts(
            str(d["assignmentId"]),
            tuple(FamilyTripReceipt.from_wire(row) for row in d["receipts"]),
            d["nextCursor"],
            int(d["serverNowMs"]),
        )
