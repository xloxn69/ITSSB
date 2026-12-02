import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { LiveClient } from "../live/convexSource";
import { convexSource, mapError } from "../live/convexSource";
import type { StaffArgs, StaffSource } from "./source";

/** Staff functions over the signed-in Convex client, referenced by name. */
export function convexStaffSource(client: LiveClient & Pick<ConvexReactClient, "action">): StaffSource {
  return {
    serverTime: convexSource(client).serverTime,
    connection(onChange) {
      return convexSource(client).connection?.(onChange) ?? (() => {});
    },
    watch(name, args, onValue, onError) {
      const query = makeFunctionReference<"query", Record<string, string>, unknown>(name);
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
      emit();
      return () => {
        active = false;
        stop();
      };
    },
    mutate(name, args) {
      return client.mutation(makeFunctionReference<"mutation", StaffArgs, unknown>(name), args);
    },
    act(name, args) {
      return client.action(makeFunctionReference<"action", StaffArgs, unknown>(name), args);
    },
  };
}
