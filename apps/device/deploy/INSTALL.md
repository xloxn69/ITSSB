# Installing the device service on the Pi (owner steps)

These steps need `sudo`, so the device owner runs them. Nothing in this repo
installs itself. Spec: [docs/04 §3, §14](../../../docs/04_RASPBERRY_PI_SOFTWARE.md).

The runtime is the Python standard library only (3.11+; Debian 13 ships
3.13), so there is no virtualenv or build step: systemd runs the source tree
with `/usr/bin/python3`.

| Path | Owner / mode | Holds |
|---|---|---|
| `/opt/itssb/current` | root, read-only to the service | `apps/device` release |
| `/etc/itssb/device.env` | root, `0600` | origin + device token (injected by systemd) |
| `/var/lib/itssb` | `itssb`, `0700` (systemd `StateDirectory`) | SQLite database |

## 1. Prerequisites

GPSD is installed and its socket is enabled (docs/03). Check with:

```sh
systemctl is-enabled gpsd.socket
python3 --version   # 3.11 or newer
```

## 2. Service account

```sh
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin itssb
```

## 3. Release files

From a checkout of the reviewed commit. Build the driver screen on the Mac
first (the Pi does not need Node): `cd apps/driver-ui && bun run build:device`
puts it in `apps/device/src/itssb_device/static/`, which the copy below
includes.

```sh
cd apps/device
REV=$(git rev-parse HEAD); VER="$(date -u +%Y.%m.%d)-${REV:0:7}"
sudo python3 deploy/itssb_release.py stage . --version "$VER" --revision "$REV"
sudo python3 deploy/itssb_release.py activate "$VER"
cd ../..
```

This copies the release to `/opt/itssb/releases/<version>` (root-owned,
read-only to the service), records its commit and file hashes in
`RELEASE.json`, and points the `/opt/itssb/current` symlink at it. Later
updates and rollbacks use the same tool
([runbook](../../../docs/runbooks/pi-update-and-rollback.md)).

## 4. Settings and credential

```sh
sudo install -d -o root -g root -m 0755 /etc/itssb
sudo install -o root -g root -m 0600 /opt/itssb/current/deploy/device.env.example /etc/itssb/device.env
sudoedit /etc/itssb/device.env
```

Set `ITSSB_DEVICE_API_ORIGIN` (the deployment's `.convex.site` URL) and
`ITSSB_DEVICE_TOKEN` (the provisioned credential). To run without cloud upload
for now, **delete both lines**. The placeholders are deliberately refused:
the service exits with status 2 and does not restart.

### Drivers who may unlock the touchscreen

For routine shifts, use **Set up shift** on the stopped bus, choose and confirm a PIN, then ask staff to approve the expected bus, named driver, pairing code, approved routes and expiry in **Drivers → Approve a shift on the bus**. Wait for **Shift installed** before unlocking. This needs internet for setup; no service restart, PIN hash command or driver-file edit. Daily renewal, relief/reassignment and forgotten PINs use another request. Finish the trip first, or have staff cancel/arrange replacement explicitly. Existing installed offline access ends at its original expiry; revocation is learned on reconnect. Once managed setup is used, legacy files never become fallback authority.

If an expired shift or forgotten PIN leaves a recording open, locked-screen setup offers **Save recording and pair**. After staff approve, the safely stopped bus finishes only that selected recording, preserving all points, stops and its original author; another recording or an active trip blocks installation.

The service owns its existing protected SQLite directory; no browser or application sudo is required. Deploy the backend endpoint and schema before updating the service and screen. Keep `ITSSB_SERVICE_TIMEZONE` configured for online starts.

The following file instructions are only for legacy technical provisioning:

Each driver gets a PIN hash, never a stored PIN. Type the PIN on the Pi
(it is read from stdin, so it does not appear in the process list):

```sh
PYTHONPATH=/opt/itssb/current/src /usr/bin/python3 -m itssb_device hash-pin
```

Then write the file, readable by the service but not editable by it:

```sh
sudoedit /etc/itssb/drivers.json
#   {"drivers": [{"driverId": "<id>", "displayName": "<name>", "pinHash": "scrypt$...",
#     "operatingGrant": "<grant>", "routeVersions": [{"routeVersionId": "<id>", "label": "<name>"}]}]}
sudo chown root:itssb /etc/itssb/drivers.json
sudo chmod 0640 /etc/itssb/drivers.json
```

To let a driver start and end runs, issue a grant in the staff console
(Drivers → Technical provisioning) for this device, that driver and their routes. It
shows the driver's whole entry once, with `driverId`, `displayName`,
`operatingGrant` and `routeVersions` filled in; replace its `pinHash`
placeholder with the `hash-pin` output (the service refuses the file until
you do), and replace any older entry for that driver. The grant is a secret:
keep the file 0640 root:itssb.
Also set `ITSSB_SERVICE_TIMEZONE` (for example `America/New_York`) in
`/etc/itssb/device.env`.

For a legacy file only, reset its PIN by replacing the hash and restarting. Without this file or a managed installed shift, the screen works but nobody can unlock it.

## 5. Install and start the unit

```sh
sudo install -o root -g root -m 0644 /opt/itssb/current/deploy/itssb-device.service \
  /etc/systemd/system/itssb-device.service
sudo systemd-analyze verify /etc/systemd/system/itssb-device.service
sudo systemctl daemon-reload
sudo systemctl enable --now itssb-device.service
```

## 6. Verify

```sh
systemctl status itssb-device --no-pager
journalctl -u itssb-device -n 50 --no-pager
curl -s http://127.0.0.1:8765/health | python3 -m json.tool
```

Expected indoors: `gps.status` is `no_fix` (or `receiver_missing` without the
USB receiver). `backend.status` is `unconfigured` until the origin and token
are set. `run` is `null` until a run is started. The service never invents one.

Restart check:

```sh
sudo systemctl restart itssb-device
curl -s http://127.0.0.1:8765/health   # new process.bootId; same run and outbox counts
```

## Update or roll back

Follow the [Pi update and rollback runbook](../../../docs/runbooks/pi-update-and-rollback.md):
`preflight` (refuses during an active trip), `stage`, stop, `backup`,
`activate`, start, and `rollback` if the new release is not accepted.
`/var/lib/itssb` is never touched by an update; the database migrates forward
on start. An install made with the old rsync step is converted once (runbook,
"Convert a first install").

## Remove

```sh
sudo systemctl disable --now itssb-device.service
sudo rm /etc/systemd/system/itssb-device.service && sudo systemctl daemon-reload
```

Before deleting `/var/lib/itssb`, check that its outbox has no pending rows.
Otherwise you discard unsent trip data.
