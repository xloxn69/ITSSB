import type { StaffArgs, StaffSource } from "./source";

type Submission = { name: "students:createAndAssign" | "students:assign" | "students:changeStop"; args: StaffArgs; summary: string };
type Snapshot = { submission: Submission | null; busy: boolean; answer: unknown; resolved: boolean };

/** Retained for the signed-in session, so navigation or a failed access read cannot discard an unanswered command. */
export class StudentRecordCommand {
  private snapshot: Snapshot = { submission: null, busy: false, answer: null, resolved: false };
  private listeners = new Set<() => void>();
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(next: Snapshot) { this.snapshot = next; this.listeners.forEach(listener => listener()); }
  reset(): boolean {
    if (this.snapshot.busy || (this.snapshot.submission && !this.snapshot.resolved)) return false;
    this.update({ submission: null, busy: false, answer: null, resolved: false });
    return true;
  }
  async send(source: StaffSource, draft: Omit<Submission, "args"> & { args: StaffArgs }): Promise<void> {
    if (this.snapshot.busy || this.snapshot.resolved) return;
    const submission = this.snapshot.submission ?? Object.freeze({ ...draft, args: Object.freeze({ ...draft.args, requestId: crypto.randomUUID() }) });
    this.update({ submission, busy: true, answer: null, resolved: false });
    let answer: unknown = null;
    try { answer = await source.mutate(submission.name, submission.args); } catch { /* An unanswered write keeps the exact command. */ }
    const env = answer as { schemaVersion?: unknown; status?: unknown; studentId?: unknown; assignmentId?: unknown } | null;
    const resolved = env?.schemaVersion === 1 && (env.status === "refused" ||
      (env.status === "accepted" && typeof env.studentId === "string" && typeof env.assignmentId === "string"));
    this.update({ submission, busy: false, answer, resolved });
  }
}
export type StudentRecordCommands = Map<string, StudentRecordCommand>;
