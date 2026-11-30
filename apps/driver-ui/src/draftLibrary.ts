import { ApiError, api } from "./api.js";
import type { DraftSummary } from "./snapshot.js";

export const DRAFT_FILTERS = {
  all: "All saved", attention: "Needs attention", draft: "Draft", waiting: "Waiting",
  approved: "Approved", rejected: "Not approved", archived: "Archived",
} as const;
export type DraftFilter = keyof typeof DRAFT_FILTERS;
export interface DraftLibraryItem extends DraftSummary { archived: boolean }
export interface DraftPage { drafts: DraftLibraryItem[]; total: number; nextCursor: string | null }
export interface DraftLibraryState {
  filter: DraftFilter; drafts: DraftLibraryItem[] | null; total: number | null;
  cursor: string | null; nextCursor: string | null; previous: (string | null)[];
  loading: boolean; error: string | null;
}
const empty = (): DraftLibraryState => ({ filter: "all", drafts: null, total: null, cursor: null, nextCursor: null, previous: [], loading: false, error: null });

/** Navigation and session changes fence late reads; review polling never replaces the page with a truncated legacy list. */
export class DraftLibrary {
  readonly state = empty();
  private generation = 0;
  constructor(private readonly changed: () => void) {}
  reset(): void { this.generation++; Object.assign(this.state, empty()); }
  async reload(): Promise<void> {
    const request = ++this.generation;
    const { filter, cursor } = this.state;
    Object.assign(this.state, { loading: true, error: null, drafts: null, total: null });
    this.changed();
    try {
      const page = await api.draftPage(filter, cursor);
      if (request !== this.generation) return;
      Object.assign(this.state, page);
    } catch (error) {
      if (request !== this.generation) return;
      this.state.error = error instanceof ApiError ? error.message : "Could not load saved routes. Retry this page.";
    } finally {
      if (request === this.generation) { this.state.loading = false; this.changed(); }
    }
  }
  async filter(filter: DraftFilter): Promise<void> {
    Object.assign(this.state, { filter, cursor: null, nextCursor: null, previous: [] });
    await this.reload();
  }
  async page(next: boolean): Promise<void> {
    if (this.state.loading) return;
    if (next) {
      if (this.state.nextCursor === null) return;
      this.state.previous.push(this.state.cursor);
      this.state.cursor = this.state.nextCursor;
    } else {
      if (this.state.previous.length === 0) return;
      this.state.cursor = this.state.previous.pop() ?? null;
    }
    await this.reload();
  }
}
