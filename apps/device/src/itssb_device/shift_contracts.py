"""Staff-approved shift exchange, docs/08 §7. No secret or PIN is in a reply."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from .local_auth import RouteChoice

STATES = {
    "pending",
    "approved",
    "downloaded",
    "installed",
    "expired",
    "revoked",
    "superseded",
    "refused",
}
GRANTED = {"approved", "downloaded", "installed"}


def _text(value: object) -> str:
    if not isinstance(value, str) or not value or len(value) > 200:
        raise ValueError("invalid shift text")
    return value


def _ms(value: object) -> int:
    if (
        isinstance(value, bool)
        or not isinstance(value, int | float)
        or not math.isfinite(value)
        or value < 0
    ):
        raise ValueError("invalid shift time")
    return int(value)


@dataclass(frozen=True, slots=True)
class ShiftGrant:
    grant_id: str
    driver_id: str
    driver_name: str
    device_id: str
    routes: tuple[RouteChoice, ...]
    issued_at_ms: int
    expires_at_ms: int

    @classmethod
    def parse(cls, body: object) -> ShiftGrant:
        if not isinstance(body, dict) or not isinstance(body.get("routeVersions"), list):
            raise ValueError("invalid shift grant")
        if any(not isinstance(r, dict) for r in body["routeVersions"]):
            raise ValueError("invalid shift route")
        routes = tuple(
            RouteChoice(_text(r["routeVersionId"]), _text(r["label"]))
            for r in body["routeVersions"]
        )
        if not 1 <= len(routes) <= 20 or len({r.route_version_id for r in routes}) != len(routes):
            raise ValueError("invalid shift routes")
        issued, expires = _ms(body["issuedAtMs"]), _ms(body["expiresAtMs"])
        if not issued < expires <= issued + 16 * 3600_000:
            raise ValueError("invalid shift expiry")
        return cls(
            _text(body["grantId"]),
            _text(body["driverUserId"]),
            _text(body["driverName"]),
            _text(body["deviceId"]),
            routes,
            issued,
            expires,
        )


@dataclass(frozen=True, slots=True)
class DriverSessionAnswer:
    request_id: str
    status: str
    server_now_ms: int
    grant: ShiftGrant | None
    pairing_expires_at_ms: int | None
    downloaded_at_ms: int | None
    installed_at_ms: int | None
    last_checked_at_ms: int | None
    code: str | None = None
    message: str | None = None

    @classmethod
    def parse(cls, body: object) -> DriverSessionAnswer:
        if (
            not isinstance(body, dict)
            or type(body.get("schemaVersion")) is not int
            or body.get("schemaVersion") != 1
            or body.get("status") not in STATES
        ):
            raise ValueError("invalid shift answer")
        b: dict[str, Any] = body
        state = b["status"]
        grant = ShiftGrant.parse(b["grant"]) if state in GRANTED else None

        def optional_time(key: str) -> int | None:
            return _ms(b[key]) if b.get(key) is not None else None

        downloaded, installed = optional_time("downloadedAtMs"), optional_time("installedAtMs")
        if (state == "downloaded" and downloaded is None) or (
            state == "installed" and (downloaded is None or installed is None)
        ):
            raise ValueError("missing shift acknowledgement")
        server_now = _ms(b["serverNowMs"])
        if (
            downloaded is not None
            and (grant is None or not grant.issued_at_ms <= downloaded <= server_now)
        ) or (
            installed is not None
            and (downloaded is None or not downloaded <= installed <= server_now)
        ):
            raise ValueError("invalid shift acknowledgement order")
        return cls(
            _text(b["requestId"]),
            state,
            _ms(b["serverNowMs"]),
            grant,
            _ms(b["pairingExpiresAtMs"]) if state == "pending" else None,
            downloaded,
            installed,
            optional_time("lastCheckedAtMs"),
            _text(b["code"]) if state == "refused" else None,
            _text(b["message"]) if state == "refused" else None,
        )
