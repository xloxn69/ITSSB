import type { ApprovedRouteReview, DraftDetail, RoutePoint } from "@itssb/contracts";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { DraftDiagram, pathSegments, reviewGapIndexes } from "./DraftDiagram";

type Focus = { label: string; points: RoutePoint[] };
const latLng = (p: RoutePoint): L.LatLngTuple => [p.latitude, p.longitude];
const coordinates = (p: RoutePoint) => `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`;
const believable = (p: RoutePoint) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
  && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;

/** An opt-in basemap: only tile coordinates go to the external provider, never labels or student data. */
function StreetMap({ draft, comparison, focus }: { draft: DraftDetail; comparison: ApprovedRouteReview | undefined; focus: Focus | null }) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [tileState, setTileState] = useState("Loading street background…");
  useEffect(() => {
    if (!host.current) return;
    const instance = L.map(host.current, { scrollWheelZoom: false });
    map.current = instance;
    instance.attributionControl.setPrefix(false);
    let failed = false;
    let live = true;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      referrerPolicy: "strict-origin-when-cross-origin",
    }).on("tileerror", () => {
      failed = true;
      if (live) setTileState("Street background incomplete or unavailable. The route overlay remains; use Schematic to review without streets.");
    }).on("load", () => {
      if (live && !failed) setTileState("Street background loaded. Road labels are reference information, not recorded GPS.");
    }).addTo(instance);
    const resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    resize.observe(host.current);
    return () => { live = false; resize.disconnect(); instance.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const layer = L.layerGroup().addTo(instance);
    const draw = (path: RoutePoint[], gap: boolean, approved = false) => {
      if (path.length < 2 || !path.every(believable)) return;
      L.polyline(path.map(latLng), {
        className: approved ? "review-approved-line" : gap ? "review-gap-line" : "review-draft-line",
        interactive: false,
      }).addTo(layer);
    };
    if (comparison) {
      draw(comparison.path, false, true);
      for (const stop of comparison.stops.filter(believable)) {
        L.circleMarker(latLng(stop), { className: "review-approved-stop", radius: 9, interactive: false }).addTo(layer);
      }
    }
    for (const segment of pathSegments(draft.path, reviewGapIndexes(draft.path, draft.gapBeforeIndexes))) draw(segment.points, segment.gap);
    for (const stop of draft.stops.filter(believable)) {
      const marker = L.marker(latLng(stop), { interactive: false, keyboard: false, icon: L.divIcon({
        className: "review-stop-marker", html: String(stop.sequence + 1), iconSize: [32, 32], iconAnchor: [16, 16],
      }) });
      marker.addTo(layer);
    }
    const points = (focus?.points ?? [...draft.path, ...draft.stops, ...(comparison?.path ?? []), ...(comparison?.stops ?? [])]).filter(believable);
    if (points.length) instance.fitBounds(L.latLngBounds(points.map(latLng)), { padding: [32, 32], maxZoom: focus ? 17 : 16, animate: false });
    return () => { layer.remove(); };
  }, [draft, comparison, focus]);
  return <div className="stack review-map-stack">
    <div ref={host} className="review-street-map" role="region" aria-label="Street map of the draft and selected review location" />
    <p role="status" className="muted small">{tileState}</p>
  </div>;
}

export function DraftReviewMap({ draft }: { draft: DraftDetail }) {
  const [streets, setStreets] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const current = draft.currentApprovedVersion;
  const gapIndexes = reviewGapIndexes(draft.path, draft.gapBeforeIndexes);
  const gaps = gapIndexes.map(index => ({ points: [draft.path[index - 1]!, draft.path[index]!], gpsLost: draft.gapBeforeIndexes?.includes(index) ?? false }));
  return <section className="card stack" aria-label="Route geography review">
    <div className="row spread">
      <h2>Review the path</h2>
      <div className="switcher" aria-label="Map presentation">
        <button className="chip" type="button" aria-pressed={!streets} onClick={() => setStreets(false)}>Schematic</button>
        <button className="chip" type="button" aria-pressed={streets} onClick={() => setStreets(true)}>Load street map</button>
      </div>
    </div>
    <p className="muted small">Street maps use an external OpenStreetMap service and share the viewed map area. No student records or stop names are sent. Schematic uses no external map service.</p>
    {current ? <label className="review-compare"><input type="checkbox" checked={compare} onChange={e => setCompare(e.target.checked)} />
      Compare current approved {current.versionNumber === null ? "version" : `v${current.versionNumber}`} · {current.label}
    </label> : <p className="muted small">{current === undefined ? "Approved-version comparison is unavailable from this server." : "No current approved version to compare."}</p>}
    <p className="small">{focus ? `Focused: ${focus.label}` : "Whole route"}</p>
    {streets ? <>
      <StreetMap key={attempt} draft={draft} comparison={compare && current ? current : undefined} focus={focus} />
      <button type="button" className="btn" onClick={() => setAttempt(x => x + 1)}>Retry street background</button>
    </> : <>
      <p className="muted small">Schematic · relative shape and stop order, without streets or road-side detail.</p>
      <DraftDiagram path={draft.path} stops={draft.stops} label={draft.label} gapBeforeIndexes={gapIndexes}
        comparison={compare && current ? current : undefined} focus={focus?.points} />
    </>}
    <p className="muted small">Solid: draft recording. Dashed: a gap between recorded samples, not measured travel. Dotted comparison: approved path, not evidence of travel.</p>
    {focus && <button type="button" className="btn" onClick={() => setFocus(null)}>Show whole route</button>}
    <div className="review-locations stack">
      {gaps.length > 0 && <h3>Inspect a location</h3>}
      {gaps.map((gap, i) => <div key={i} className="stack review-location">
        <button className="btn" type="button" onClick={() => setFocus({ label: `${gap.gpsLost ? "GPS" : "Recording"} gap ${i + 1}`, points: gap.points })}>Focus {gap.gpsLost ? "GPS" : "recording"} gap {i + 1}</button>
        <p className="muted small">{gap.gpsLost ? "Missing GPS" : "Long recording interval"} between {coordinates(gap.points[0]!)} and {coordinates(gap.points[1]!)}. The road taken between these points is unknown.</p>
      </div>)}
      <h3>Stops in order</h3>
      {draft.stops.length === 0 && <p className="muted small">No stops were marked.</p>}
      <ol className="review-stop-list">{draft.stops.map(stop => <li key={stop.sequence}>
        <button type="button" className="btn" onClick={() => setFocus({ label: `Stop ${stop.sequence + 1}: ${stop.label}`, points: [stop] })}>Focus stop {stop.sequence + 1}: {stop.label}</button>
        <p className="muted small">{coordinates(stop)}{stop.instructions ? ` · ${stop.instructions}` : ""}</p>
      </li>)}</ol>
    </div>
    {compare && current && <details className="review-comparison">
      <summary>Current approved stops</summary>
      <ul>{current.stops.map((stop, i) => <li key={i}>{stop.sequence === null ? "Order unknown" : `Stop ${stop.sequence + 1}`} · {stop.label} · {coordinates(stop)}{stop.instructions ? ` · ${stop.instructions}` : ""}</li>)}</ul>
      <p className="muted small">Comparison does not move assignments or change an active trip.</p>
    </details>}
  </section>;
}
