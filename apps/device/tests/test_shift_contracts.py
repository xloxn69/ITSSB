"""Fictional shift receipts keep server permission and device delivery distinct."""

import copy
import json
from pathlib import Path

import pytest

from itssb_device.shift_contracts import DriverSessionAnswer

FIXTURE = (
    Path(__file__).resolve().parents[3] / "packages/contracts/fixtures/driverSession.installed.json"
)


def test_installed_receipt_keeps_identity_expiry_and_delivery_times() -> None:
    result = DriverSessionAnswer.parse(json.loads(FIXTURE.read_text()))
    assert result.status == "installed" and result.grant is not None
    assert result.grant.driver_id == "demo_driver_001"
    assert result.grant.routes[0].route_version_id == "demo_route_version_003"
    assert result.downloaded_at_ms < result.installed_at_ms < result.server_now_ms
    assert result.grant.expires_at_ms > result.server_now_ms


@pytest.mark.parametrize(
    "change",
    [
        {"installedAtMs": None},
        {"downloadedAtMs": None},
        {"schemaVersion": 2},
        {"status": "usable"},
    ],
)
def test_unknown_or_unconfirmed_installation_is_not_an_installed_grant(change: dict) -> None:
    body = json.loads(FIXTURE.read_text()) | change
    with pytest.raises(ValueError):
        DriverSessionAnswer.parse(body)


def test_backend_cannot_extend_the_device_policy_beyond_one_day() -> None:
    body = copy.deepcopy(json.loads(FIXTURE.read_text()))
    body["grant"]["expiresAtMs"] = body["grant"]["issuedAtMs"] + 17 * 3600_000
    with pytest.raises(ValueError):
        DriverSessionAnswer.parse(body)
