import { describe, expect, it } from "vitest";
import { countSearchTerms, inventorySearchRunnable, MAX_INVENTORY_SEARCH_TERMS } from "./staffInventory.js";

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

describe("inventory search terms", () => {
  it("counts runs of letters and digits, as the search index splits them", () => {
    expect(countSearchTerms("Bus 12")).toBe(2);
    expect(countSearchTerms("Pi-in-Bus 7")).toBe(4);
    expect(countSearchTerms("  Zuri   Harbor  ")).toBe(2);
    expect(countSearchTerms("Ünïcode Straße 9")).toBe(3);
    expect(countSearchTerms("?! --")).toBe(0);
  });

  it("runs an empty search or 1 to 16 terms in at most 80 characters, and nothing else", () => {
    expect(inventorySearchRunnable("")).toBe(true);
    expect(inventorySearchRunnable("   ")).toBe(true);
    expect(inventorySearchRunnable(words(MAX_INVENTORY_SEARCH_TERMS))).toBe(true);
    expect(inventorySearchRunnable(words(MAX_INVENTORY_SEARCH_TERMS + 1))).toBe(false);
    expect(inventorySearchRunnable("x".repeat(80))).toBe(true);
    expect(inventorySearchRunnable("x".repeat(81))).toBe(false);
    expect(inventorySearchRunnable("?!")).toBe(false);
  });
});
