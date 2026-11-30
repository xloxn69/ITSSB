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
