import type { StaffArgs, StaffSource } from "./source";

export type AccessDraft = { userId: string; access: "active" | "inactive"; reason: string; confirmationName: string };

/** An unanswered command keeps its exact details and request ID for retries. */
export class StaffAccessCommand {
  pending: Readonly<AccessDraft & { requestId: string }> | null = null;
  private sending = false;

  async send(source: StaffSource, draft: AccessDraft): Promise<unknown> {
    if (this.sending) return null;
    this.pending ??= Object.freeze({ ...draft, requestId: crypto.randomUUID() });
    this.sending = true;
    try {
      const raw = await source.mutate("staffAccess:set", this.pending as StaffArgs);
      const answer = raw as { schemaVersion?: unknown; status?: unknown } | null;
      if (answer?.schemaVersion === 1 && ["ok", "refused", "access_unavailable"].includes(answer.status as string)) this.pending = null;
      return raw;
    } finally {
      this.sending = false;
    }
  }
}
