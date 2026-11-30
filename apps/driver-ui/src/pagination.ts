/** Fixed pages keep long lists reachable on the seven-inch screen. */
const pages = new Map<string, number>();
export function clearPages(): void { pages.clear(); }

export function paginateLists(root: HTMLElement, scope: string, refresh: () => void): void {
  const lists = root.querySelectorAll<HTMLElement>(".list, .roster, .diagnostics-page .checks, .diagnostics-page dl.kv");
  lists.forEach((list, index) => {
    const rows = [...list.children].filter((el) => el.matches(".item, .check, dt, .choice"));
    if (list.matches(".choices") && rows.length <= 2) return;
    const limit = list.matches(".choices") ? 1 : list.matches("dl") ? 4 : list.matches(".checks") ? 2 : 2;
    if (rows.length <= limit) return;
    const key = `${scope}:${index}`;
    const count = Math.ceil(rows.length / limit);
    const page = Math.min(pages.get(key) ?? 0, count - 1);
    pages.set(key, page);
    for (const [i, row] of rows.entries()) {
      if (i < page * limit || i >= (page + 1) * limit) {
        if (row.tagName === "DT") row.nextElementSibling?.remove();
        row.remove();
      }
    }
    const controls = document.createElement("div"); controls.className = "pager";
    const previous = document.createElement("button"), next = document.createElement("button"), label = document.createElement("span");
    previous.className = next.className = "btn";
    previous.textContent = "Previous"; next.textContent = "Next";
    previous.disabled = page === 0; next.disabled = page === count - 1;
    previous.onclick = () => { pages.set(key, Math.max(0, (pages.get(key) ?? 0) - 1)); refresh(); };
    next.onclick = () => { pages.set(key, Math.min(count - 1, (pages.get(key) ?? 0) + 1)); refresh(); };
    label.textContent = `${page + 1} / ${count}`; label.setAttribute("aria-live", "polite");
    controls.append(previous, label, next);
    if (list.matches("dl")) { const wrapper = document.createElement("div"); wrapper.className = "measurements"; list.replaceWith(wrapper); wrapper.append(list, controls); }
    else list.append(controls);
  });
}
