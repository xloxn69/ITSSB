"""Staff-only review wire mirror; the device never calls staff functions."""

from typing import NotRequired, TypedDict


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
