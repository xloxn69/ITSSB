import { useRef, useState } from "react";
import { commandView, type CommandView } from "./enrollmentModel";
import type { FamilyArgs, FamilySource } from "./familySource";

type EnrollmentCommand = {
  name: "enrollment:request" | "guardianLinks:request";
  args: Readonly<FamilyArgs>;
};

/** Keep the exact command in page memory until its outcome is known. */
export function useEnrollmentCommand(source: FamilySource) {
  const pending = useRef<EnrollmentCommand | null>(null);
  const inFlight = useRef(false);
  const accepted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<CommandView | null>(null);

  async function perform(command: EnrollmentCommand) {
    if (inFlight.current) return;
    inFlight.current = true;
    accepted.current = false;
    setBusy(true);
    let result: CommandView;
    try {
      result = commandView(await source.mutate(command.name, command.args));
    } catch {
      result = { kind: "unconfirmed" };
    }
    // An uncertain answer retains the payload. A receipt ends the flow; a
    // definitive refusal allows a new draft with a new command identity.
    if (result.kind !== "unconfirmed" && result.kind !== "sent") pending.current = null;
    accepted.current = result.kind === "sent";
    setView(result);
    inFlight.current = false;
    setBusy(false);
  }

  function send(name: EnrollmentCommand["name"], build: (requestId: string) => FamilyArgs) {
    if (inFlight.current || pending.current) return;
    const command = { name, args: Object.freeze(build(crypto.randomUUID())) };
    pending.current = command;
    return perform(command);
  }

  function retry() {
    if (view?.kind === "unconfirmed" && pending.current) return perform(pending.current);
  }

  function startAnotherRequest() {
    if (inFlight.current || !accepted.current) return false;
    accepted.current = false;
    pending.current = null;
    setView(null);
    return true;
  }

  return {
    busy, view, send, retry, startAnotherRequest,
    locked: busy || pending.current !== null,
    edited() { if (!pending.current && !inFlight.current) setView(null); },
  };
}
