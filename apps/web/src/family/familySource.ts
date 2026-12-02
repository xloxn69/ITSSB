/**
 * Family enrollment, link and check-in calls (docs/08 §9.1–§9.2). The
 * server derives who is asking from the sign-in; these pages only show what
 * it answers, and treat a missing answer as "not confirmed", never as done.
 */
import { makeFunctionReference } from "convex/server";
import type { LiveClient } from "../live/convexSource";
import { mapError } from "../live/convexSource";
import type { Unsubscribe } from "../tracking/store";

export type FamilyQueryName =
  | "enrollment:previewInvitation"
  | "enrollment:myRequests"
  | "guardianLinks:myRequests"
  | "tracking:myAssignments"
  | "checkIns:forAssignment"
  | "checkIns:receiptsForAssignment"
  | "schoolContact:get";

export type FamilyMutationName = "enrollment:request" | "guardianLinks:request" | "checkIns:record" | "staffInvitations:redeem";

export type FamilyArgs = Record<string, string | null>;

export interface FamilySource {
  watch(name: FamilyQueryName, args: FamilyArgs, onValue: (raw: unknown) => void, onError: (error: unknown) => void): Unsubscribe;
  mutate(name: FamilyMutationName, args: FamilyArgs): Promise<unknown>;
}

// Distinct query keys force a server answer after reconnect, even if the SDK
// still caches the contact from an earlier subscription.
let contactRead = 0;

export function convexFamilySource(client: LiveClient): FamilySource {
  const watch: FamilySource["watch"] = (name, args, onValue, onError) => {
    const query = makeFunctionReference<"query", FamilyArgs, unknown>(name);
    const watcher = client.watchQuery(query as Parameters<LiveClient["watchQuery"]>[0], args);
    let active = true;
    const emit = () => {
      if (!active) return;
      try {
        const value = watcher.localQueryResult();
        if (value !== undefined) onValue(value);
      } catch (error) {
        onError(mapError(error));
      }
    };
    const stop = watcher.onUpdate(emit);
    // The SDK can retain results. Wait for a server callback on these reads.
    if (name !== "checkIns:forAssignment" && name !== "checkIns:receiptsForAssignment" && name !== "schoolContact:get") emit();
    return () => {
      active = false;
      stop();
    };
  };

  return {
    watch(name, args, onValue, onError) {
      if (name !== "schoolContact:get") return watch(name, args, onValue, onError);

      let connected: boolean | undefined;
      let stopRead: Unsubscribe | undefined;
      const report = (state: { isWebSocketConnected: boolean; hasEverConnected: boolean }) => {
        const available = state.isWebSocketConnected || !state.hasEverConnected;
        if (available === connected) return;
        connected = available;
        stopRead?.();
        stopRead = undefined;
        if (available) {
          stopRead = watch(name, { ...args, readKey: String(++contactRead) }, onValue, onError);
        } else {
          onError(new Error("School contact connection lost"));
        }
      };
      report(client.connectionState?.() ?? { isWebSocketConnected: true, hasEverConnected: true });
      const stopConnection = client.subscribeToConnectionState?.(report);
      return () => {
        stopConnection?.();
        stopRead?.();
      };
    },
    mutate(name, args) {
      return client.mutation(makeFunctionReference<"mutation", FamilyArgs, unknown>(name), args);
    },
  };
}
