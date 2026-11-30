/** Keep unchanged controls mounted while map tiles and age labels update. */
export function reconcile(current: Node, next: Node): Node {
  if (!(current instanceof HTMLElement) && current.isEqualNode(next)) return current;
  if (!(current instanceof HTMLElement) || !(next instanceof HTMLElement) ||
      current.tagName !== next.tagName || current.className !== next.className ||
      current.dataset.renderKey !== next.dataset.renderKey ||
      current.dataset.screen !== next.dataset.screen) {
    current.parentNode?.replaceChild(next, current);
    return next;
  }
  for (const name of current.getAttributeNames()) if (!next.hasAttribute(name)) current.removeAttribute(name);
  for (const attr of next.attributes) current.setAttribute(attr.name, attr.value);
  current.onclick = next.onclick;
  // Leaflet owns this subtree. The surrounding view still updates normally.
  if (next.classList.contains("live-map-slot") && next.dataset.mapReady === "true") return current;
  const oldChildren = [...current.childNodes], newChildren = [...next.childNodes];
  for (let i = 0; i < Math.max(oldChildren.length, newChildren.length); i++) {
    const old = oldChildren[i], fresh = newChildren[i];
    if (!old && fresh) current.appendChild(fresh);
    else if (old && !fresh) current.removeChild(old);
    else if (old && fresh) reconcile(old, fresh);
  }
  return current;
}

const guardedRoots = new WeakSet<HTMLElement>();
/** A touch compatibility click can target a new control under the released finger. */
export function guardPressTargets(root: HTMLElement): void {
  if (guardedRoots.has(root)) return;
  guardedRoots.add(root);
  let pressed: HTMLButtonElement | null = null;
  root.addEventListener("pointerdown", event => {
    pressed = event.isPrimary && event.target instanceof Element ? event.target.closest("button") : null;
  }, true);
  root.addEventListener("pointercancel", () => { pressed = null; }, true);
  root.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target.closest("button") : null;
    const valid = event.detail === 0 || (target !== null && target === pressed && pressed.isConnected);
    pressed = null;
    if (target && !valid) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
}
