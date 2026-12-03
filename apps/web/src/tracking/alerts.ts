/** The inbox and preference commands belong to the signed-in tracking page. */
import { alertsSnapshot, preferenceSaveSnapshot, preferenceSnapshot } from "./mapping";
import type { AlertItem, Preference } from "./model";
import type { TrackingSource, Unsubscribe } from "./store";

type PreferenceCommand = Parameters<NonNullable<TrackingSource["setPreference"]>>[0];
interface PendingPreference { command: PreferenceCommand; saving: boolean; uncertain: boolean }
export type AlertsState =
  | { kind: "unavailable" }
  | { kind: "loading" }
  | { kind: "ready"; alerts: AlertItem[]; preference: Preference | null; saving: boolean; saveFailed: boolean;
      pending: PreferenceCommand | null; preferenceUnavailable: boolean; saveRejected: boolean }
  | { kind: "failed" };

export class AlertsStore {
  state: AlertsState;
  private listeners = new Set<() => void>();
  private unsubs: Unsubscribe[] = [];
  private alerts: AlertItem[] | null = null;
  private preference: Preference | null = null;
  private assignmentId: string | null = null;
  private preferenceUnavailable = false;
  private pending = new Map<string, PendingPreference>();
  private access = new Map<string, symbol>();
  private generation = 0;
  private inboxUnavailable = false;
  private inboxFailed = false;
  private preferenceFailed = false;
  private saveRejected = false;

  constructor(private readonly source: TrackingSource) {
    this.state = source.alerts ? { kind: "loading" } : { kind: "unavailable" };
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(assignmentId: string): void {
    this.pause();
    if (!this.source.alerts) return;
    this.assignmentId = assignmentId;
    const current = this.generation;
    const active = () => current === this.generation;
    this.set({ kind: "loading" });
    this.unsubs.push(this.source.alerts(raw => {
      if (!active()) return;
      try {
        const snap = alertsSnapshot(raw);
        this.inboxFailed = false;
        this.inboxUnavailable = snap.kind !== "ready";
        if (snap.kind !== "ready") {
          this.alerts = null;
          this.preference = null;
          this.access.delete(assignmentId);
          this.render(); return;
        }
        this.alerts = snap.alerts.filter(a => a.assignmentId === assignmentId);
        this.render();
      } catch { this.inboxFailed = true; this.render(); }
    }, () => { if (active()) { this.inboxFailed = true; this.render(); } }));
    if (this.source.preference) this.unsubs.push(this.source.preference(assignmentId, raw => {
      if (!active()) return;
      try {
        const snap = preferenceSnapshot(raw);
        this.preferenceFailed = false;
        if (snap.kind !== "ready") {
          this.access.delete(assignmentId);
          this.preference = null;
          this.preferenceUnavailable = true;
        } else {
          if (snap.preference.assignmentId !== assignmentId) throw new Error("Preference belongs to another trip");
          if (!this.access.has(assignmentId)) this.access.set(assignmentId, Symbol());
          this.preferenceUnavailable = false;
          this.apply(snap.preference);
        }
        this.render();
      } catch { this.preferenceFailed = true; this.render(); }
    }, () => { if (active()) { this.preferenceFailed = true; this.render(); } }));
    if (this.source.connection) {
      let disconnected = false;
      this.unsubs.push(this.source.connection(connected => {
        if (!active()) return;
        if (!connected) disconnected = true;
        else if (disconnected && this.state.kind === "failed") this.start(assignmentId);
      }));
    }
  }

  /** Tab/trip navigation ends subscriptions while retaining unanswered commands. */
  pause(): void {
    this.generation += 1;
    for (const unsubscribe of this.unsubs) unsubscribe();
    this.unsubs = [];
    this.assignmentId = null;
    this.alerts = null;
    this.preference = null;
    this.preferenceUnavailable = false;
    this.inboxUnavailable = false;
    this.inboxFailed = false;
    this.preferenceFailed = false;
    this.saveRejected = false;
    this.set(this.source.alerts ? {kind:"loading"} : {kind:"unavailable"});
  }

  /** Sign-out disposes all protected state, including unanswered changes. */
  stop(): void { this.pause(); this.pending.clear(); this.access.clear(); }

  retainAssignments(ids: readonly string[]): void {
    for (const id of this.access.keys()) if (!ids.includes(id)) this.access.delete(id);
    for (const id of this.pending.keys()) if (!ids.includes(id)) this.pending.delete(id);
  }

  /** An unresolved command can only be resent with its original identity and values. */
  async save(approachingEnabled: boolean, approachingMinutes: number, tripUpdatesEnabled?: boolean): Promise<void> {
    const id = this.assignmentId;
    if (!id || !this.preference || !this.source.setPreference || !this.access.has(id)) return;
    let pending = this.pending.get(id);
    if (pending?.saving) return;
    if (!pending) {
      pending = {command:{requestId:crypto.randomUUID(), assignmentId:id, approachingEnabled, approachingMinutes,
        ...(tripUpdatesEnabled === undefined ? {} : { tripUpdatesEnabled })},
        saving:false, uncertain:false};
      this.pending.set(id, pending);
    }
    const access = this.access.get(id);
    const observed = this.preference;
    pending.saving = true;
    this.saveRejected = false;
    this.render();
    try {
      const raw = await this.source.setPreference({...pending.command});
      if (this.pending.get(id) !== pending) return;
      const snap = preferenceSaveSnapshot(raw);
      if (snap.kind === "invalid" && !pending.uncertain) {
        this.pending.delete(id);
        if (this.assignmentId === id) this.saveRejected = true;
        this.render();
        return;
      }
      if (snap.kind !== "ready" || snap.preference.assignmentId !== id || this.access.get(id) !== access) {
        throw new Error("Save not confirmed for this trip");
      }
      this.pending.delete(id);
      if (this.assignmentId === id && (this.preference === observed
        || (snap.preference.updatedAtMs ?? -Infinity) > (this.preference?.updatedAtMs ?? -Infinity))) {
        this.apply(snap.preference);
      }
    } catch {
      if (this.pending.get(id) !== pending) return;
      pending.uncertain = true;
    }
    pending.saving = false;
    this.render();
  }

  retry(): Promise<void> {
    const pending = this.assignmentId && this.pending.get(this.assignmentId);
    return pending ? this.save(pending.command.approachingEnabled, pending.command.approachingMinutes) : Promise.resolve();
  }

  private apply(preference: Preference): void {
    // A delayed save receipt must not replace a newer subscribed choice.
    if (!this.preference || (preference.updatedAtMs ?? -Infinity) >= (this.preference.updatedAtMs ?? -Infinity)) {
      this.preference = preference;
    }
  }

  private render(): void {
    if (this.inboxUnavailable) { this.set({kind:"unavailable"}); return; }
    if (this.inboxFailed || this.preferenceFailed) { this.set({kind:"failed"}); return; }
    if (this.alerts === null) return;
    const pending = this.assignmentId ? this.pending.get(this.assignmentId) : undefined;
    this.set({kind:"ready", alerts:this.alerts, preference:this.preference, pending:pending?.command ?? null,
      saving:pending?.saving ?? false, saveFailed:pending?.uncertain ?? false,
      preferenceUnavailable:this.preferenceUnavailable, saveRejected:this.saveRejected});
  }

  private set(state: AlertsState): void {
    this.state = {...state};
    for (const listener of this.listeners) listener();
  }
}
