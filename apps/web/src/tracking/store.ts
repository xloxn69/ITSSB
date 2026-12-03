/**
 * Owns the selected assignment, its subscriptions, and the screen state
 * (docs/06 §6, mirrored from the iOS `TrackViewModel`). Framework-free so the
 * state rules are tested without a browser.
 */
import { type Instant, queryClock, readInstant, type ServerClock, verifiedClock } from "./clock";
import { assignmentsSnapshot, MappingError, routeSnapshot, runSnapshot } from "./mapping";
import type { AssignmentSummary, RouteGeometry, RunSnapshot, TrackedRun, TripNotices } from "./model";

export type Unsubscribe = () => void;

/** The backend no longer accepts the session (the auth SDK's typed failure). */
export class SessionExpiredError extends Error {
  constructor() {
    super("Session expired");
    this.name = "SessionExpiredError";
  }
}

/**
 * Raw `tracking:*` results. Values are unvalidated wire data; the store
 * maps them. Implemented by the Convex client and by development fixtures.
 */
export interface TrackingSource {
  assignments(onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  run(assignmentId: string, onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  route(assignmentId: string, onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  /** `tracking:serverTime`: uncached `serverNowMs`. Rejects when unavailable. */
  serverTime(): Promise<number>;
  /** `notifications:myAlerts`. Optional: a source without it shows no inbox. */
  alerts?(onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  /** `notifications:myPreference`. */
  preference?(assignmentId: string, onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  /** `notifications:setPreferences`; resolves with the raw result. */
  setPreference?(args: {
    requestId: string;
    assignmentId: string;
    approachingEnabled: boolean;
    tripUpdatesEnabled?: boolean;
    approachingMinutes: number;
  }): Promise<unknown>;
  /**
   * Reports whether live updates can currently arrive. A disconnected client
   * keeps its last answers without an error, so the store must know.
   */
  connection?(onChange: (connected: boolean) => void): Unsubscribe;
}

/**
 * While disconnected, a remembered no-trip answer is history with its receipt;
 * no-access is replaced. Tracking stays with its position age advancing and a
 * connection notice.
 */
export function connectionNotice(state: TrackState, connectionLost: boolean): "replace" | "banner" | "history" | null {
  if (!connectionLost) return null;
  if (state.kind === "no_active_run") return "history";
  if (state.kind === "access_unavailable") return "replace";
  if (state.kind === "tracking") return "banner";
  return null;
}

export interface TrackContext {
  assignment: AssignmentSummary;
  /** Null until `tracking:myRoute` answers, or if it answered for another route version. */
  route: RouteGeometry | null;
  /** After a disconnect, remembered geometry is for map context only. */
  routeNeedsConfirmation?: boolean;
  /** Today's ended trip and calendar notice; retained as history while disconnected. */
  notices: TripNotices;
  /** Recorded device receipt; never used as proof of freshness. */
  receivedAtWallMs?: number | undefined;
}

/**
 * Explicit screen states. Fresh vs. stale is not stored: it depends on the
 * clock, so the view derives it every second from `run` and `clock`.
 */
export type TrackState =
  | { kind: "loading" }
  | { kind: "tracking"; context: TrackContext; run: TrackedRun; clock: ServerClock }
  | { kind: "no_active_run"; context: TrackContext; clock: ServerClock }
  /** No approved assignment, or access was removed. Protected data is cleared. */
  | { kind: "access_unavailable" }
  /** The backend no longer accepts the session. Protected data is cleared. */
  | { kind: "session_expired" }
  /** Recoverable failure. Never presented as "no trip". */
  | { kind: "failed"; message: string };

export const TRANSPORT_FAILURE = "Couldn't reach the tracking service. Check your connection and try again.";
export const INVALID_DATA_FAILURE = "The tracking service sent data this app couldn't verify, so it isn't shown.";

export function stateForError(error: unknown): TrackState {
  if (error instanceof SessionExpiredError) return { kind: "session_expired" };
  if (error instanceof MappingError) return { kind: "failed", message: INVALID_DATA_FAILURE };
  return { kind: "failed", message: TRANSPORT_FAILURE };
}

export class TrackStore {
  state: TrackState = { kind: "loading" };
  assignments: AssignmentSummary[] = [];
  /** False while a restart has not yet received an authoritative assignment result. */
  assignmentsConfirmed = false;
  selectedAssignmentId: string | null = null;
  private unavailableAssignmentId: string | null = null;
  get requestedTripUnavailable(): boolean {
    return this.unavailableAssignmentId !== null && this.state.kind === "access_unavailable";
  }
  /** True while live updates can't arrive (after a connection existed). */
  connectionLost = false;

  private listeners = new Set<() => void>();
  private generation = 0;
  private unsubAssignments: Unsubscribe | null = null;
  private unsubConnection: Unsubscribe | null = null;
  private unsubSelection: Unsubscribe[] = [];
  private unsubRoute: Unsubscribe | null = null;
  private routeGeneration = 0;
  private routeNeedsConfirmation = false;
  private route: RouteGeometry | null = null;
  private snapshot: { value: RunSnapshot; receivedAtWallMs: number } | null = null;
  private verified: ServerClock | null = null;
  private clockGeneration = 0;
  /** Bumped by `stop`; subscription answers from an earlier session are dropped. */
  private session = 0;

  constructor(
    readonly source: TrackingSource,
    private readonly now: () => Instant = readInstant,
  ) {}

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts (or restarts) the assignment subscription and verifies server time. */
  start(): void {
    this.stop();
    const session = this.session;
    this.verifyServerTime();
    this.unsubConnection =
      this.source.connection?.((connected) => {
        if (session !== this.session || this.connectionLost === !connected) return;
        this.connectionLost = !connected;
        // Back online: time may have drifted while away, so measure it again.
        if (connected) {
          this.verifyServerTime();
          if (this.selectedAssignmentId) this.observeRoute(this.selectedAssignmentId);
        } else {
          this.routeNeedsConfirmation = true;
          this.stopRouteSubscription();
        }
        if (this.selectedAssignmentId) this.render();
        else this.set(this.state);
      }) ?? null;
    // Answers for a stopped session (a signed-out account) are dropped.
    this.unsubAssignments = this.source.assignments(
      (raw) => {
        if (session === this.session) this.applyAssignments(raw);
      },
      (error) => {
        if (session === this.session) this.fail(error);
      },
    );
  }

  /**
   * Cancels every subscription and drops protected data, back to the neutral
   * starting state: on sign-out nothing of this account (assignments, run,
   * route, verified time) is left for the next one (docs/13 §5 A10).
   */
  stop(): void {
    this.unsubAssignments?.();
    this.unsubAssignments = null;
    this.unsubConnection?.();
    this.unsubConnection = null;
    this.session += 1;
    this.connectionLost = false;
    this.clearSelection();
    this.assignments = [];
    this.assignmentsConfirmed = false;
    this.unavailableAssignmentId = null;
    // A server-time answer still on its way belongs to the stopped session.
    this.clockGeneration += 1;
    this.verified = null;
    this.set({ kind: "loading" });
  }

  retry(): void {
    this.start();
  }

  /** Switches to another approved assignment (docs/06 §8). */
  select(assignmentId: string): void {
    if (assignmentId === this.selectedAssignmentId) return;
    if (!this.assignments.some((a) => a.assignmentId === assignmentId)) return;
    this.unavailableAssignmentId = null;
    this.beginSelection(assignmentId);
  }

  /**
   * Drops verified time and measures it again. Call when the page becomes
   * visible again: a sleeping device can pause the monotonic clock.
   */
  reverifyServerTime(): void {
    this.verified = null;
    this.render();
    this.verifyServerTime();
  }

  private verifyServerTime(): void {
    const attempt = ++this.clockGeneration;
    const sent = this.now();
    this.source.serverTime().then(
      (serverNowMs) => {
        if (attempt !== this.clockGeneration) return;
        // An unusable sample leaves the clock unverified: never fresh.
        this.verified = verifiedClock(sent, this.now(), serverNowMs);
        this.render();
      },
      () => {
        // Unavailable: stay unverified, so nothing is shown as fresh.
      },
    );
  }

  private applyAssignments(raw: unknown): void {
    let snapshot: ReturnType<typeof assignmentsSnapshot>;
    try {
      snapshot = assignmentsSnapshot(raw);
    } catch (error) {
      this.fail(error);
      return;
    }
    this.assignmentsConfirmed = true;
    if (snapshot.kind === "access_unavailable") {
      this.unavailableAssignmentId ??= this.selectedAssignmentId;
      this.assignments = [];
      this.clearSelection();
      this.set(snapshot.reason === "unauthenticated" ? { kind: "session_expired" } : { kind: "access_unavailable" });
      return;
    }
    this.assignments = snapshot.assignments;
    const missingSelection = this.selectedAssignmentId && !this.assignments.some(a => a.assignmentId === this.selectedAssignmentId)
      ? this.selectedAssignmentId : this.unavailableAssignmentId;
    if (missingSelection) {
      this.unavailableAssignmentId = missingSelection;
      this.clearSelection();
      this.set({ kind: "access_unavailable" });
      return;
    }
    const first = snapshot.assignments[0];
    if (!first) {
      this.clearSelection();
      this.set({ kind: "access_unavailable" });
    } else if (this.selectedAssignmentId && this.assignments.some((a) => a.assignmentId === this.selectedAssignmentId)) {
      this.render();
    } else {
      this.beginSelection(first.assignmentId);
    }
  }

  /** Cancel the old subscriptions, start a new generation, clear protected details, enter loading. */
  private beginSelection(assignmentId: string): void {
    this.clearSelection();
    const current = this.generation;
    this.selectedAssignmentId = assignmentId;
    this.set({ kind: "loading" });
    const guard =
      <T>(fn: (value: T) => void) =>
      (value: T) => {
        if (current === this.generation) fn(value);
      };
    const unsubscribe = this.source.run(
      assignmentId,
      guard((raw) => this.applyRun(raw)),
      guard((error) => this.fail(error)),
    );
    if (current !== this.generation) {
      unsubscribe();
      return;
    }
    this.unsubSelection = [unsubscribe];
    this.observeRoute(assignmentId);
  }

  private observeRoute(assignmentId: string): void {
    if (this.connectionLost || this.selectedAssignmentId !== assignmentId) return;
    const current = ++this.routeGeneration;
    const unsubscribe = this.source.route(
      assignmentId,
      (raw) => {
        if (current === this.routeGeneration) this.applyRoute(assignmentId, raw);
      },
      (error) => {
        if (current === this.routeGeneration) this.fail(error);
      },
    );
    if (current === this.routeGeneration) this.unsubRoute = unsubscribe;
    else unsubscribe();
  }

  private stopRouteSubscription(): void {
    this.routeGeneration += 1;
    this.unsubRoute?.();
    this.unsubRoute = null;
  }

  private applyRoute(assignmentId: string, raw: unknown): void {
    try {
      const snapshot = routeSnapshot(raw);
      if (snapshot.kind === "ready") {
        this.route = snapshot.route.assignmentId === assignmentId ? snapshot.route : null;
        if (this.route) this.routeNeedsConfirmation = false;
      } else {
        this.snapshot = { value: snapshot, receivedAtWallMs: this.now().wallMs };
      }
      this.render();
    } catch (error) {
      this.fail(error);
    }
  }

  private applyRun(raw: unknown): void {
    try {
      this.snapshot = { value: runSnapshot(raw), receivedAtWallMs: this.now().wallMs };
      this.render();
    } catch (error) {
      this.fail(error);
    }
  }

  private render(): void {
    const selected = this.selectedAssignmentId;
    const assignment = this.assignments.find((a) => a.assignmentId === selected);
    if (!selected || !assignment) return;
    const snap = this.snapshot;
    if (!snap) {
      this.set({ kind: "loading" });
      return;
    }
    const value = snap.value;
    switch (value.kind) {
      case "ready": {
        if (value.assignmentId !== selected) return;
        const clock = this.verified ?? queryClock(value.serverNowMs, snap.receivedAtWallMs);
        this.set({ kind: "tracking", context: this.context(assignment, value), run: value.run, clock });
        return;
      }
      case "no_active_run": {
        if (value.assignmentId !== selected) return;
        const clock = this.verified ?? queryClock(value.serverNowMs, snap.receivedAtWallMs);
        this.set({ kind: "no_active_run", context: this.context(assignment, value), clock });
        return;
      }
      case "access_unavailable":
        this.unavailableAssignmentId ??= this.selectedAssignmentId;
        this.clearSelection();
        this.set(value.reason === "unauthenticated" ? { kind: "session_expired" } : { kind: "access_unavailable" });
        return;
    }
  }

  /** Only geometry for the run's own route version is drawn. */
  private context(
    assignment: AssignmentSummary,
    { routeVersionId, notices }: { routeVersionId: string; notices: TripNotices },
  ): TrackContext {
    return {
      assignment, route: this.route?.routeVersionId === routeVersionId ? this.route : null, notices,
      routeNeedsConfirmation: this.routeNeedsConfirmation,
      receivedAtWallMs: this.snapshot?.receivedAtWallMs,
    };
  }

  private fail(error: unknown): void {
    this.clearSelection();
    this.set(stateForError(error));
  }

  private clearSelection(): void {
    for (const unsub of this.unsubSelection) unsub();
    this.unsubSelection = [];
    this.generation += 1;
    this.selectedAssignmentId = null;
    this.stopRouteSubscription();
    this.route = null;
    this.routeNeedsConfirmation = this.connectionLost;
    this.snapshot = null;
  }

  private set(state: TrackState): void {
    // A new object each time, so subscribers see a change even for the same state.
    this.state = { ...state };
    for (const listener of this.listeners) listener();
  }
}

/** The parts of `document` and `window` the foreground check listens to. */
export interface ForegroundTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * Re-measures server time whenever the page is shown again: a sleeping
 * device can pause the monotonic clock (docs/08 §8.1). Returns a cleanup.
 */
export function reverifyOnForeground(
  store: Pick<TrackStore, "reverifyServerTime">,
  doc: ForegroundTarget & { readonly visibilityState: string },
  win: ForegroundTarget,
): Unsubscribe {
  const reverify = () => {
    if (doc.visibilityState === "visible") store.reverifyServerTime();
  };
  doc.addEventListener("visibilitychange", reverify);
  win.addEventListener("pageshow", reverify);
  return () => {
    doc.removeEventListener("visibilitychange", reverify);
    win.removeEventListener("pageshow", reverify);
  };
}
