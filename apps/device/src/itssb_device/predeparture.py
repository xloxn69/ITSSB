"""Read-only route preparation; no run or attendance is created here."""

from __future__ import annotations

import json
import threading
from collections.abc import Callable
from http import HTTPStatus
from typing import Any

from .local_auth import KioskSession
from .roster_contracts import RouteRoster
from .students import StudentDesk

PREPARATION_CACHE_MS = 15 * 60 * 1000


class RoutePreparation:
    def __init__(self, students: StudentDesk) -> None:
        self.students = students
        self._lock = threading.Lock()
        # Authority is bounded by monotonic time and the server grant expiry.
        # A service restart requires a new online authorization before viewing.
        self._cache: dict[tuple[str, str, str], tuple[dict[str, Any], int, int]] = {}

    def roster(
        self, session: KioskSession, route: object, guard: Callable[[], None]
    ) -> tuple[int, dict[str, Any]]:
        driver = session.driver
        if (
            driver is None
            or not driver.operating_grant
            or not isinstance(route, str)
            or route not in {r.route_version_id for r in driver.route_versions}
        ):
            return HTTPStatus.FORBIDDEN, {
                "error": "NOT_YOUR_ROUTE",
                "message": "Choose one of your authorized routes.",
            }
        key = (driver.driver_id, driver.operating_grant, str(route))
        with self._lock:
            guard()
            now = self.students.mono_ms()
            cached = self._cache.get(key)
            if cached is not None and 0 <= now - cached[1] < min(5000, cached[2]):
                return HTTPStatus.OK, self._view(cached, now, False)
            reply = self.students.client.post(
                "/device/v1/route-roster",
                json.dumps(
                    {
                        "schemaVersion": 1,
                        "driverOperatingGrant": driver.operating_grant,
                        "routeVersionId": route,
                    }
                ).encode(),
            )
            guard()
            if reply.kind == "ok":
                try:
                    parsed = RouteRoster.from_wire(reply.data)
                    if parsed.route_version_id != route:
                        raise ValueError("routeVersionId")
                except (KeyError, TypeError, ValueError):
                    pass
                else:
                    lifetime = min(
                        PREPARATION_CACHE_MS, parsed.authorized_until_ms - parsed.server_now_ms
                    )
                    cached = (reply.data, now, lifetime)
                    self._cache[key] = cached
                    if self.students.mono_ms() - now < lifetime:
                        return HTTPStatus.OK, self._view(cached, self.students.mono_ms(), False)
            if reply.kind == "refused":
                self._cache.pop(key, None)
                return HTTPStatus.FORBIDDEN, {
                    "error": reply.code or "REFUSED",
                    "message": "The school server refused this route roster. "
                    "Ask your transport office.",
                }
            elapsed = self.students.mono_ms()
            if cached is not None and 0 <= elapsed - cached[1] < cached[2]:
                return HTTPStatus.OK, self._view(cached, elapsed, True)
            self._cache.pop(key, None)
            return HTTPStatus.SERVICE_UNAVAILABLE, {
                "error": "PREPARATION_UNAVAILABLE",
                "message": "No authorized route roster is available. "
                "Connect to the school server to prepare it.",
            }

    @staticmethod
    def _view(cached: tuple[dict[str, Any], int, int], now: int, stale: bool) -> dict[str, Any]:
        data, received, lifetime = cached
        return {
            **data,
            "ageMs": max(0, now - received),
            "remainingMs": max(0, lifetime - (now - received)),
            "stale": stale,
        }
