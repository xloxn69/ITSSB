import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { colors, driverColors, touchTarget } from "@itssb/ui";
import { formatAge } from "./format.js";
import type { Observed } from "./snapshot.js";
import { mapPositionCurrent, type LiveMapResponse, type MapObservation } from "./mapState.js";
export type { MapObservation, LiveMapResponse } from "./mapState.js";


let map: L.Map | null = null;
let host: HTMLDivElement | null = null;
let drawn: L.LayerGroup | null = null;
let lastGeometry = "";
let marker: L.Marker | null = null;
let followed: string | null = null;
let tileNotice: { caption: HTMLDivElement; update(data: LiveMapResponse): void } | null = null;

export function clearLiveMap(): void {
  map?.remove(); map = null; host = null; drawn = null; marker = null; followed = null; lastGeometry = "";
  tileNotice?.caption.remove();
  tileNotice = null;
}

/** Reuse the map across one-second DOM refreshes: no new tile requests or camera resets from rendering. */
export function mountLiveMap(root: HTMLElement, o: Observed, observation: MapObservation, now: number): void {
  const slot = root.querySelector<HTMLElement>(".live-map-slot");
  if (!o.snapshot?.session?.unlocked) { clearLiveMap(); return; }
  if (!slot || !observation.data) { if (slot) clearLiveMap(); return; }
  if (!observation.data.position && !observation.data.routeMap?.path.length) return;
  if (!host) {
    host = document.createElement("div"); host.className = "live-map";
    slot.replaceChildren(host);
    map = L.map(host, { zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, zoomAnimation: false,
      fadeAnimation: false, markerZoomAnimation: false });
    map.attributionControl.setPrefix(false);
    const caption = document.createElement("div");
    caption.className = "tile-note";
    caption.hidden = true;
    let visible = observation.data;
    const missingTiles = new Set<HTMLElement>();
    const loadedTiles = new Set<HTMLElement>();
    function refreshCaption() {
      caption.hidden = missingTiles.size === 0;
      if (caption.hidden) return;
      const currentSlot = caption.parentElement;
      const compact = !!currentSlot && currentSlot.clientHeight < touchTarget.driverAction &&
        !!currentSlot.closest(".cockpit .journey-panel")?.querySelector(":scope > .trip-identity-wide");
      caption.classList.toggle("compact", compact);
      if (compact) {
        caption.textContent = loadedTiles.size ? "Tiles incomplete" : "No street tiles";
        return;
      }
      if (loadedTiles.size) {
        caption.textContent = "Street tiles incomplete";
        return;
      }
      const overlays = [
        (visible.routeMap?.path.length ?? 0) > 1 ? "route" : null,
        visible.position ? "GPS" : null,
      ].filter(Boolean).join(" and ");
      caption.textContent = overlays ? `Street tiles unavailable · ${overlays} still shown` : "Street tiles unavailable";
    }
    tileNotice = { caption, update(data) { visible = data; refreshCaption(); } };
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      referrerPolicy: "strict-origin-when-cross-origin",
    }).on({
      tileerror: ({ tile }) => { loadedTiles.delete(tile); missingTiles.add(tile); refreshCaption(); },
      tileload: ({ tile }) => { missingTiles.delete(tile); loadedTiles.add(tile); refreshCaption(); },
      tileunload: ({ tile }) => { missingTiles.delete(tile); loadedTiles.delete(tile); refreshCaption(); },
    }).addTo(map);
    drawn = L.layerGroup().addTo(map);
  } else if (host.parentElement !== slot) slot.replaceChildren(host);
  if (tileNotice) {
    if (tileNotice.caption.parentElement !== slot) slot.append(tileNotice.caption);
    tileNotice.update(observation.data);
  }
  // Measure the current layout before choosing a camera center.
  map!.invalidateSize({ animate: false, pan: false });
  const viewport = `${slot.clientWidth}x${slot.clientHeight}`;
  const d = observation.data;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const palette = colors[dark ? "dark" : "light"];
  const geometry = JSON.stringify([d.runId, d.routeMap?.path, d.stops, dark, viewport]);
  if (geometry !== lastGeometry) {
    drawn!.clearLayers();
    const path = d.routeMap?.path ?? [];
    if (path.length > 1) L.polyline(path.map((p) => [p.latitude, p.longitude]), { color: palette.route, weight: 5, interactive: false }).addTo(drawn!);
    for (const stop of d.stops) L.circleMarker([stop.latitude, stop.longitude], { radius: 7, color: palette.route, fillColor: driverColors[dark ? "dark" : "light"].surface,
      fillOpacity: 1, weight: 3, interactive: false }).addTo(drawn!);
    if (!d.position && path.length > 1) map!.fitBounds(path.map((p) => [p.latitude, p.longitude]), { padding: [24, 24] });
    lastGeometry = geometry;
  }
  if (d.position) {
    const current = mapPositionCurrent(o, observation, now);
    const el = document.createElement("div"); el.className = `map-bus ${current ? "current" : "old"}`;
    const img = document.createElement("img"); img.src = "./bus-logo.png"; img.alt = ""; el.append(img);
    const label = document.createElement("span");
    label.textContent = `${current ? "GPS" : "Last known"} · ${formatAge(d.position.ageMs + Math.max(0, now - observation.receivedAt))}`;
    el.append(label);
    const latlng: L.LatLngExpression = [d.position.latitude, d.position.longitude];
    const markerIcon = L.divIcon({ html: el, className: "bus-marker-wrap", iconSize: [48, 48], iconAnchor: [24, 24] });
    if (!marker) marker = L.marker(latlng, { icon: markerIcon, interactive: false, keyboard: false }).addTo(map!);
    else marker.setLatLng(latlng).setIcon(markerIcon);
    const positionKey = `${d.position.capturedAtMs}:${d.runId}:${viewport}`;
    if (followed !== positionKey) { map!.setView(latlng, 15, { animate: false }); followed = positionKey; }
  } else if (marker) { marker.remove(); marker = null; }

}
