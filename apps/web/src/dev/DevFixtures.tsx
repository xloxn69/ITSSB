import type { MyAssignmentsResult } from "@itssb/contracts";
import { useMemo, useState } from "react";
import { FamilyApp } from "../family/FamilyApp";
import { TrackPage } from "../family/TrackPage";
import { Shell } from "../Shell";
import { SignInScreen } from "../live/SignInScreen";
import { StaffApp } from "../staff/StaffApp";
import { TrackStore } from "../tracking/store";
import { FIXTURE_SCENARIOS, type FixtureScenario, fixtureSource } from "./fixtureSource";
import { FAMILY_FLOW_VARIANTS, type FamilyFlowVariant, familyFlowSource } from "./familyFlowFixtures";
import { SIGN_IN_VARIANTS, type SignInVariant, signInFixtureFlow } from "./signInFixtures";
import { STAFF_VARIANTS, type StaffVariant, staffFixtureSource } from "./staffFixtures";
import { withPagedInventory } from "./pagedInventoryFixtures";

/**
 * Development only: `?fixture=<scenario>` renders a family screen, and
 * `?fixture=staff…#/staff/<page>` a staff page, with fictional data.
 */
export default function DevFixtures() {
  // Read once: a scanned-link fixture rewrites the URL to drop the code.
  const [params] = useState(() => new URLSearchParams(location.search));
  const requested = params.get("fixture") ?? "";
  const flowVariant = params.get("v") ?? "default";
  const firstUse = requested === "family-first-use";
  const flows =
    (requested === "family-flows" || firstUse) && (FAMILY_FLOW_VARIANTS as readonly string[]).includes(flowVariant)
      ? (flowVariant as FamilyFlowVariant)
      : null;
  const flowSource = useMemo(() => (flows ? familyFlowSource(flows) : null), [flows]);
  const flowStore = useMemo(() => {
    if (!flows) return null;
    const source = fixtureSource(flows === "receipts-guardian" ? "two-students" : flows === "receipts-no-trip" ? "no-run" : flows === "receipts-offline" ? "offline-live" : "live");
    if (firstUse) return new TrackStore({ ...source, assignments: (onValue) => {
      onValue({ schemaVersion: 1, status: "ready", serverNowMs: Date.now(), assignments: [] } satisfies MyAssignmentsResult);
      return () => {};
    } });
    if (flows !== "receipts-guardian") return new TrackStore(source);
    return new TrackStore({ ...source, assignments: (onValue, onError) => source.assignments(raw => {
      const result = raw as MyAssignmentsResult;
      onValue(result.status === "ready" ? { ...result, assignments: result.assignments.map(a => ({ ...a, relationship: "guardian" })) } : result);
    }, onError) });
  }, [firstUse, flows]);
  const family = (FIXTURE_SCENARIOS as readonly string[]).includes(requested) ? (requested as FixtureScenario) : null;
  const staff = (STAFF_VARIANTS as readonly string[]).includes(requested) ? (requested as StaffVariant) : null;
  const signInVariant =
    requested === "sign-in" && (SIGN_IN_VARIANTS as readonly string[]).includes(flowVariant)
      ? (flowVariant as SignInVariant)
      : requested === "sign-in"
        ? "email"
        : null;
  const signInFlow = useMemo(() => (signInVariant ? signInFixtureFlow(signInVariant) : null), [signInVariant]);
  const trackingFlows = useMemo(() => familyFlowSource("default"), []);
  const store = useMemo(() => (family ? new TrackStore(fixtureSource(family)) : null), [family]);
  const staffSource = useMemo(() => (staff ? withPagedInventory(staffFixtureSource(staff, flowVariant === "access-unconfirmed")) : null), [staff, flowVariant]);
  return (
    <Shell right={<span className="badge">Fictional data</span>}>
      {signInFlow && <SignInScreen flow={signInFlow} />}
      {store && <FamilyApp source={trackingFlows} store={store} track={<TrackPage store={store} onSignIn={() => location.reload()} />} />}
      {staffSource && <StaffApp source={staffSource} />}
      {flowSource && flowStore && (
        <FamilyApp source={flowSource} store={flowStore} track={<TrackPage store={flowStore} familySource={flowSource} onSignIn={() => location.reload()} />} />
      )}
      {!store && !staffSource && !flowSource && !signInFlow && (
        <nav className="card stack">
          <h1>Fixture screens</h1>
          {FIXTURE_SCENARIOS.map((s) => (
            <a key={s} href={`?fixture=${s}`}>
              {s}
            </a>
          ))}
          {SIGN_IN_VARIANTS.map((v) => (
            <a key={v} href={`?fixture=sign-in&v=${v}`}>
              sign-in {v}
            </a>
          ))}
          {STAFF_VARIANTS.map((s) => (
            <a key={s} href={`?fixture=${s}#/staff/routes`}>
              {s}
            </a>
          ))}
        </nav>
      )}
    </Shell>
  );
}
