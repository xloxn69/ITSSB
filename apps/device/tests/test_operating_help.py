"""Kiosk recovery details are local configuration, never cloud credentials or telemetry."""

from itssb_device.config import load_config
from itssb_device.service import Service


def test_configured_operating_help_reaches_local_snapshot_without_device_token(tmp_path):
    service = Service(
        load_config(
            {
                "ITSSB_DATABASE_PATH": str(tmp_path / "device.sqlite3"),
                "ITSSB_BUS_LABEL": "Example Bus 12",
                "ITSSB_OFFICE_CONTACT": "Example dispatch radio channel 2",
                "ITSSB_DEVICE_TOKEN": "fictional-device-token-for-test",
            }
        )
    )
    snapshot = service.board.snapshot()
    assert snapshot["operatingHelp"] == {
        "busLabel": "Example Bus 12",
        "officeContact": "Example dispatch radio channel 2",
    }
    assert "fictional-device-token-for-test" not in str(snapshot)
