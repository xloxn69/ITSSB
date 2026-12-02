import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { spacing, touchTarget } from "@itssb/ui";
import busMark from "../../../../docs/assets/logo/mark.svg";
import type { LivePosition, RouteGeometry } from "../tracking/model";

export interface MapFacts {
  route: RouteGeometry;
  position: LivePosition | null;
  dimBus: boolean;
  busLabel: string;
  positionAge: string | null;
}
export type StreetState = "loading" | "ready" | "partial" | "unavailable";

/** One persistent camera: clock ticks update facts, never reset a family's manual pan. */
export function mountStreetMap(host: HTMLElement, initial: MapFacts,
  onFollow: (following: boolean) => void, onStreets: (state: StreetState) => void) {
  const map = L.map(host, { zoomControl: false, inertia: false, scrollWheelZoom: false, zoomAnimation: false,
    fadeAnimation: false, markerZoomAnimation: false, attributionControl: true });
  map.attributionControl.setPrefix(false);
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  });
  const drawn = L.layerGroup().addTo(map);
  let facts = initial;
  let bus: L.Marker | null = null;
  let geometry = "";
  let following = false;
  let movingCamera = false;
  let needsFrame = true;
  let goodTiles = 0;
  let failedTiles = 0;

  function moveCamera(action: () => void) {
    movingCamera = true;
    try { action(); } finally { movingCamera = false; }
  }
  function setFollowing(value: boolean) { following = value; onFollow(value); }
  map.on("movestart", () => { if (!movingCamera) setFollowing(false); });
  tiles.on("loading", () => { goodTiles = 0; failedTiles = 0; onStreets("loading"); });
  tiles.on("tileload", () => { goodTiles += 1; });
  tiles.on("tileerror", () => { failedTiles += 1; });
  tiles.on("load", () => onStreets(failedTiles ? goodTiles ? "partial" : "unavailable" : "ready"));

  function frameRoute() {
    if (!host.clientWidth || !host.clientHeight) { needsFrame = true; return; }
    const points = [...facts.route.path, facts.route.assignedStop, ...(facts.position ? [facts.position] : [])];
    moveCamera(() => map.fitBounds(points.map(p => [p.latitude, p.longitude]), {
      padding: [touchTarget.standard, touchTarget.standard], maxZoom: 16, animate: false,
    }));
    needsFrame = false;
  }

  function update(next: MapFacts) {
    facts = next;
    const nextGeometry = JSON.stringify([next.route.assignmentId, next.route.routeVersionId,
      next.route.path, next.route.assignedStop]);
    if (geometry !== nextGeometry) {
      geometry = nextGeometry;
      drawn.clearLayers();
      if (next.route.path.length > 1) L.polyline(next.route.path.map(p => [p.latitude, p.longitude]), {
        color: "var(--color-route)", weight: spacing.xs, opacity: 1, interactive: false,
      }).addTo(drawn);
      const stop = document.createElement("span"); stop.className = "street-stop";
      L.marker([next.route.assignedStop.latitude, next.route.assignedStop.longitude], {
        interactive: false, keyboard: false,
        icon: L.divIcon({ html: stop, className: "street-stop-wrap", iconSize: [spacing.xl, spacing.xl],
          iconAnchor: [spacing.md, spacing.md] }),
      }).addTo(drawn);
      setFollowing(false);
      needsFrame = true;
    }
    if (next.position) {
      const marker = document.createElement("div");
      marker.className = `street-bus${next.dimBus ? " is-historical" : ""}`;
      const image = document.createElement("img"); image.src = busMark; image.alt = "";
      const chip = document.createElement("span"); chip.className = "street-bus-label";
      chip.textContent = `${next.dimBus ? "Last known · " : ""}${next.busLabel}${next.positionAge ? ` · ${next.positionAge}` : ""}`;
      marker.append(image, chip);
      const icon = L.divIcon({ html: marker, className: "street-bus-wrap",
        iconSize: [touchTarget.standard, touchTarget.standard],
        iconAnchor: [touchTarget.standard / 2, touchTarget.standard / 2] });
      const coordinate: L.LatLngExpression = [next.position.latitude, next.position.longitude];
      if (!bus) bus = L.marker(coordinate, { icon, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
      else bus.setLatLng(coordinate).setIcon(icon);
      if (following && !needsFrame) moveCamera(() => map.panTo(coordinate, { animate: false }));
    } else {
      bus?.remove(); bus = null;
      if (following) setFollowing(false);
    }
    if (needsFrame) frameRoute();
  }

  const resize = new ResizeObserver(() => {
    if (!host.clientWidth || !host.clientHeight) return;
    map.invalidateSize({ animate: false, pan: false });
    if (needsFrame) frameRoute();
  });
  resize.observe(host);
  update(initial);
  tiles.addTo(map);
  return {
    update,
    fit() { setFollowing(false); frameRoute(); },
    follow() {
      const position = facts.position;
      if (!position) return;
      setFollowing(true);
      moveCamera(() => map.setView([position.latitude, position.longitude],
        Math.max(map.getZoom(), 15), { animate: false }));
    },
    zoom(delta: number) { setFollowing(false); moveCamera(() => map.setZoom(map.getZoom() + delta, { animate: false })); },
    retryTiles() { tiles.redraw(); },
    destroy() { resize.disconnect(); map.remove(); },
  };
}
