#!/usr/bin/env node
// Fails when a Convex module is missing from the committed
// apps/backend/convex/_generated/api.d.ts (AGENTS.md "When the owner corrects
// the same behavior twice, make the fix a check").
//
// `bun run check` typechecks against the committed file, so a new module that
// was never regenerated slips through until someone runs `convex dev`.
//
// Usage: node scripts/check-convex-api.mjs [convexDir]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** Module keys Convex generates: every .ts file except tests, config and _generated. */
export function expectedModules(convexDir) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "_generated") walk(path);
        continue;
      }
      if (!name.endsWith(".ts") || name.endsWith(".d.ts") || name.endsWith(".test.ts")) continue;
      if (name === "schema.ts" || name === "auth.config.ts" || name === "convex.config.ts") continue;
      out.push(relative(convexDir, path).slice(0, -3).split(sep).join("/"));
    }
  };
  walk(convexDir);
  return out.sort();
}

/** Modules not listed in the generated API types. */
export function missingModules(convexDir) {
  const api = readFileSync(join(convexDir, "_generated", "api.d.ts"), "utf8");
  return expectedModules(convexDir).filter((m) => !api.includes(`"../${m}.js"`));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] ?? "apps/backend/convex";
  const missing = missingModules(dir);
  if (missing.length > 0) {
    console.error(
      `convex/_generated/api.d.ts is missing: ${missing.join(", ")}.\n` +
        "Fix: in apps/backend run `bun x convex codegen` (or `convex dev --once` against a development deployment) " +
        "and commit the regenerated _generated files. Rule: AGENTS.md, a repeated correction becomes a check.",
    );
    process.exit(1);
  }
  console.log("OK: every Convex module is in the generated API types");
}
