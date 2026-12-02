/** Fixed pages keep long lists reachable on the seven-inch screen. */
const pages = new Map<string, number>();
/** Up to this many choices show together; more are paged one at a time. */
const CHOICES_TOGETHER = 2;
/** Whether a list of `count` choices is paged, so the selected one can be off the visible page. */
export function choicesPaged(count: number): boolean { return count > CHOICES_TOGETHER; }
const anchors = new Map<string, string>();
export function clearPages(scope?: string): void {
  if (scope === undefined) {
    pages.clear();
    anchors.clear();
    return;
  }
  for (const key of pages.keys()) {
    if (!key.startsWith(`${scope}:`)) continue;
    pages.delete(key);
    anchors.delete(key);
  }
}

export function paginateLists(root: HTMLElement, scope: string, refresh: () => void): void {
  const lists = root.querySelectorAll<HTMLElement>(".list, .roster, .diagnostics-page .checks, .diagnostics-page dl.kv");
  lists.forEach((list, index) => {
    const rows = [...list.children].filter((el) => el.matches(".item, .check, dt, .choice"));
    if (list.matches(".choices") && !choicesPaged(rows.length)) return;
    const limit = list.matches(".choices") ? 1 : list.matches("dl") ? 4 : list.matches(".checks") ? 2 : 2;
    if (rows.length <= limit) return;
    const key = `${scope}:${index}`;
    const count = Math.ceil(rows.length / limit);
    const page = Math.min(pages.get(key) ?? 0, count - 1);
    // A roster refresh can insert/remove students before the driver's page.
    // Keep its first student in place rather than reusing that slot for a different child.
    const anchored = rows.findIndex(row => (row as HTMLElement).dataset.renderKey === anchors.get(key));
    const keyed = rows.every(row => (row as HTMLElement).dataset.renderKey);
    const start = keyed && anchored >= 0 ? anchored : page * limit;
    pages.set(key, Math.floor(start / limit));
    if (keyed) anchors.set(key, (rows[start] as HTMLElement).dataset.renderKey!);
    for (const [i, row] of rows.entries()) {
      if (i < start || i >= start + limit) {
        if (row.tagName === "DT") row.nextElementSibling?.remove();
        row.remove();
      }
    }
    const controls = document.createElement("div"); controls.className = "pager";
    const previous = document.createElement("button"), next = document.createElement("button"), label = document.createElement("span");
    previous.className = next.className = "btn";
    previous.textContent = "Previous"; next.textContent = "Next";
    previous.disabled = start === 0; next.disabled = start + limit >= rows.length;
    const move = (offset: number) => {
      const position = Math.max(0, Math.min(rows.length - 1, offset));
      pages.set(key, Math.floor(position / limit));
      if (keyed) anchors.set(key, (rows[position] as HTMLElement).dataset.renderKey!);
      refresh();
    };
    previous.onclick = () => move(start - limit);
    next.onclick = () => move(start + limit);
    label.textContent = keyed ? `${start + 1}–${Math.min(start + limit, rows.length)} / ${rows.length}` : `${page + 1} / ${count}`;
    label.setAttribute("aria-live", "polite");
    controls.append(previous, label, next);
    if (list.matches("dl")) { const wrapper = document.createElement("div"); wrapper.className = "measurements"; list.replaceWith(wrapper); wrapper.append(list, controls); }
    else list.append(controls);
  });
}
