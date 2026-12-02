import type { ShiftGrant } from "@itssb/contracts";
import { api, fetchSession, noAnswer } from "./api.js";
import { formatAge } from "./format.js";
import { h } from "./views.js";

export interface ShiftStatus {
  status: "none" | "saved" | "pending" | "approved" | "downloaded" | "installed" | "expired" | "revoked" | "superseded" | "refused" | "clock_check_required";
  available: boolean;
  requestId?: string;
  recordingToSave?: string | null;
  pairingCode?: string;
  pairingExpiresAtMs?: number | null;
  offline?: boolean;
  lastCheckedAgeMs?: number | null;
  remainingMs?: number;
  problem?: string | null;
  grant?: ShiftGrant;
}

/** Holds only transient PIN entry. Saved requests and secrets belong to the service. */
export class ShiftFlow {
  status: ShiftStatus | null = null;
  error: string | null = null;
  busy = false;
  phase: "status" | "pin" | "confirm" = "status";
  pin = "";
  private firstPin = "";
  private recoveryRecording: string | null = null;
  private generation = 0;
  private receivedAt = 0;
  private loading = false;
  private routePage = 0;
  constructor(private changed: () => void) {}

  leave(): void { this.generation++; this.pin = this.firstPin = ""; this.phase = "status"; this.error = null; this.recoveryRecording = null; }
  async refresh(): Promise<void> {
    if (this.loading) return;
    const generation = this.generation;
    this.loading = true;
    try {
      const status = await api.shiftStatus();
      if (generation !== this.generation) return;
      const changed = status.requestId !== this.status?.requestId || status.status !== this.status?.status;
      this.status = status; this.receivedAt = performance.now(); this.error = null;
      if (changed) { this.routePage = 0; await fetchSession(); }
    } catch {
      if (generation === this.generation) this.error = "Cannot check the saved shift. The device service must answer before setup can continue.";
    } finally { this.loading = false; this.changed(); }
  }
  private newPin(): void { this.recoveryRecording = this.status?.recordingToSave ?? null; this.pin = this.firstPin = ""; this.phase = "pin"; this.error = null; this.changed(); }
  private async submit(): Promise<void> {
    if (this.pin !== this.firstPin) { this.error = "PINs did not match. Enter the PIN again."; this.pin = this.firstPin = ""; this.phase = "pin"; this.changed(); return; }
    const pin = this.pin;
    this.pin = this.firstPin = "";
    this.phase = "status"; this.busy = true;
    const generation = this.generation;
    this.changed();
    try {
      const status = await api.beginShift(crypto.randomUUID(), pin, this.recoveryRecording);
      if (generation === this.generation) { this.status = status; this.receivedAt = performance.now(); this.error = null; await fetchSession(); }
    } catch (error) {
      if (generation === this.generation) this.error = noAnswer(error) ? "No answer. Check shift to recover the saved request before making another." : error instanceof Error ? error.message : "Setup could not be saved.";
    } finally { this.busy = false; this.changed(); }
  }
  view(back: () => void): HTMLElement {
    const button = (label: string, action: () => void, disabled = false) => h("button", { class: "btn", onclick: action, disabled: this.busy || disabled }, label);
    const head = h("div", { class: "row" }, button("Back", back), h("h1", {}, "Driver shift"));
    if (this.phase !== "status") {
      return h("main", { class: "page" }, head, h("div", { class: "split" },
        h("div", { class: "card" }, h("h2", {}, this.phase === "pin" ? "Choose your shift PIN" : "Enter the PIN again"),
          h("p", { class: "muted" }, this.error ?? (this.recoveryRecording ? "Office approval will save the current recording, keeping every captured point, then install your shift." : "Use 4–12 digits. Saving locks this screen until the office approves and the bus installs this shift.")),
          button(this.phase === "pin" ? "Confirm PIN" : this.recoveryRecording ? "Save recording and pair" : "Save pairing request", () => {
            if (this.phase === "pin") { this.firstPin = this.pin; this.pin = ""; this.phase = "confirm"; this.changed(); }
            else void this.submit();
          }, this.pin.length < 4)),
        h("div", { class: "card" }, h("div", { class: "pin", label: `${this.pin.length} digits entered` }, this.pin ? "•".repeat(this.pin.length) : "Enter PIN"),
          h("div", { class: "keypad" }, ...["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "Delete"].map(key => h("button", { class: "key", onclick: () => {
            this.pin = key === "Clear" ? "" : key === "Delete" ? this.pin.slice(0, -1) : (this.pin + key).slice(0, 12); this.changed();
          } }, key))))));
    }
    const status = this.status;
    const elapsed = Math.max(0, performance.now() - this.receivedAt);
    const age = status?.lastCheckedAgeMs == null ? null : status.lastCheckedAgeMs + elapsed;
    const expired = status !== null && ["installed", "approved", "downloaded", "pending"].includes(status.status) && (status.remainingMs ?? 0) <= elapsed;
    const state = expired ? "expired" : status?.status ?? "loading";
    const titles = { loading: "Checking saved shift…", none: "No managed shift", saved: "Saved; waiting to contact school", pending: "Give this code to your office", approved: "Approved; waiting for download", downloaded: "Downloaded; installation pending", installed: "Shift installed", expired: "Shift expired", revoked: "Access withdrawn", superseded: "A newer request replaced this shift", refused: "School refused this request", clock_check_required: "Clock check needed" } as const;
    const routes = status?.grant?.routeVersions ?? [];
    const maxPage = Math.max(0, Math.ceil(routes.length / 3) - 1);
    this.routePage = Math.min(this.routePage, maxPage);
    return h("main", { class: "page" }, head, h("div", { class: "split" },
      h("div", { class: "card" }, h("h2", {}, state === "saved" && !status?.offline && status?.problem ? "Saved request needs attention" : titles[state]),
        this.error ? h("p", { class: "check-line lv-problem" }, this.error) : null,
        !status?.offline && status?.problem ? h("p", { class: "check-line lv-problem" }, status.problem) : null,
        status?.pairingCode && state === "pending" && !this.error ? h("div", { class: "pin", label: "Pairing code" }, status.pairingCode.slice(0, 5) + " " + status.pairingCode.slice(5)) : null,
        h("p", { class: "muted" }, status?.offline ? "School connection unavailable. No new approval is assumed." : age === null ? "Office approval and an installation receipt are required." : `School checked ${formatAge(age)} ago.`),
        h("div", { class: "row" }, button("Check shift", () => { void this.refresh(); }),
          state === "installed" ? button("Unlock driver", back) : null,
          button(state === "none" ? "Set up shift" : "New shift / PIN", () => this.newPin(), !status?.available || this.error !== null))),
      h("div", { class: "card" }, status?.grant ? h("h2", {}, status.grant.driverName) : h("h2", {}, "Before your trip"),
        status?.grant ? h("p", { class: "muted" }, `Expires ${new Date(status.grant.expiresAtMs).toLocaleString()}`) : h("p", { class: "muted" }, "Set a PIN here. The office confirms this bus, driver, routes and expiry. No file editing or restart."),
        ...routes.slice(this.routePage * 3, this.routePage * 3 + 3).map(route => h("p", {}, route.label)),
        routes.length > 3 ? h("div", { class: "row" }, button("Previous routes", () => { this.routePage--; this.changed(); }, this.routePage === 0), button("Next routes", () => { this.routePage++; this.changed(); }, this.routePage === maxPage)) : null,
        h("p", { class: "muted" }, "Renewals, relief drivers and forgotten PINs need a new office approval. Finish the trip first. Offline access ends at the original expiry."))));
  }
}
