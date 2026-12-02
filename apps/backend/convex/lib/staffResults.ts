import {
  type InventorySearchRefused,
  MAX_INVENTORY_SEARCH_LENGTH,
  MAX_INVENTORY_SEARCH_TERMS,
  SCHEMA_VERSION,
  type StaffOpResult,
} from "@itssb/contracts";
import { v } from "convex/values";
import { accessUnavailable } from "./staff";

/** Return validator for a `StaffOpResult` with these refusal codes. */
export function staffActionResult<const C extends readonly [string, string, ...string[]]>(codes: C) {
  const [a, b, ...rest] = codes;
  return v.union(
    v.object({ schemaVersion: v.literal(SCHEMA_VERSION), status: v.literal("ok"), serverNowMs: v.number() }),
    v.object({
      schemaVersion: v.literal(SCHEMA_VERSION),
      status: v.literal("refused"),
      serverNowMs: v.number(),
      code: v.union(v.literal(a), v.literal(b), ...rest.map((c) => v.literal(c))),
      message: v.string(),
    }),
    accessUnavailable,
  );
}

export const okResult = <C extends string>(): StaffOpResult<C> => ({
  schemaVersion: SCHEMA_VERSION,
  status: "ok",
  serverNowMs: Date.now(),
});

export const refusedResult = <C extends string>(code: C, message: string): StaffOpResult<C> => ({
  schemaVersion: SCHEMA_VERSION,
  status: "refused",
  serverNowMs: Date.now(),
  code,
  message,
});

/** Trimmed text of 1..max characters, or null. */
export function boundedText(raw: string | undefined, max: number): string | null {
  const text = raw?.trim() ?? "";
  return text && text.length <= max ? text : null;
}

/**
 * A search the server cannot run (over 80 characters or 16 terms, or no
 * letters or digits) is answered with a refusal, never thrown, so the page
 * can say what to change. Check it after the staff check, so a non-staff
 * caller is denied before anything about the request is judged.
 */
export const searchRefused = (): InventorySearchRefused => ({
  schemaVersion: SCHEMA_VERSION,
  status: "refused",
  serverNowMs: Date.now(),
  code: "invalid_search",
  message: `Use at most ${MAX_INVENTORY_SEARCH_TERMS} words and ${MAX_INVENTORY_SEARCH_LENGTH} characters, with letters or numbers.`,
});

export const searchRefusedValidator = v.object({
  schemaVersion: v.literal(SCHEMA_VERSION),
  status: v.literal("refused"),
  serverNowMs: v.number(),
  code: v.literal("invalid_search"),
  message: v.string(),
});
