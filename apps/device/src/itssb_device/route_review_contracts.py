"""Staff-only review wire mirror; the device never calls staff functions."""

from typing import Literal, NotRequired, TypedDict


class ReviewPoint(TypedDict):
    latitude: float
    longitude: float


class ApprovedReviewStop(ReviewPoint):
    sequence: int | None
    label: str
    instructions: str | None


class ApprovedRouteReview(TypedDict):
    routeVersionId: str
    label: str
    versionNumber: int | None
    approvedAtMs: int | None
    path: list[ReviewPoint]
    stops: list[ApprovedReviewStop]


class DraftComparisonFields(TypedDict):
    currentApprovedVersion: NotRequired[ApprovedRouteReview | None]


class ApproveDraftArgs(TypedDict):
    draftId: str
    reason: NotRequired[str]


class ReviewedAssignmentStop(TypedDict):
    assignmentId: str
    stopId: str


class RevisionStopMapping(TypedDict):
    stopId: str
    toSequence: int | None


class ScheduleRouteRevisionArgs(TypedDict):
    draftId: str
    requestId: str
    currentVersionId: str
    effectiveServiceDate: str
    serviceTimezone: str
    reviewedAssignmentStops: list[ReviewedAssignmentStop]
    stopMapping: list[RevisionStopMapping]
    removalReason: NotRequired[str]
    reviewReason: NotRequired[str]


class RouteRevisionSchedule(TypedDict):
    scheduleId: str
    draftId: str
    effectiveServiceDate: str
    serviceTimezone: str
    effectiveAtMs: int
    state: Literal["scheduled", "waiting_for_trip", "needs_review", "applied", "cancelled"]
    reviewMessage: NotRequired[str]
    appliedVersionId: NotRequired[str]


class RouteInventoryPageArgs(TypedDict):
    text: NotRequired[str]
    cursor: NotRequired[str]


class DraftInventoryPageArgs(TypedDict):
    status: Literal["submitted", "approved", "rejected"]
    cursor: NotRequired[str]


class RouteInventoryPageFields(TypedDict):
    nextCursor: str | None


class IssuedRouteInvitationFields(TypedDict):
    routeLabel: NotRequired[str]
    routeDirection: NotRequired[Literal["to_school", "from_school"]]
