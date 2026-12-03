import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FamilyTrackingVisibility } from "./FamilyTrackingVisibility";
import { RouteDiagram } from "./RouteDiagram";
import type { MapFacts, mountStreetMap, StreetState } from "./streetMap";

type MapController = ReturnType<typeof mountStreetMap>;

function subscribeVisibility(changed: () => void) {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}
const documentIsVisible = () => !document.hidden;

/** Street context is optional; approved geometry and truthful text survive tile failures. */
export function RouteMap(props: MapFacts & { stopIsHistorical?: boolean | undefined }) {
  const visible = useContext(FamilyTrackingVisibility);
  const documentVisible = useSyncExternalStore(subscribeVisibility, documentIsVisible);
  const active = visible && documentVisible;
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<MapController | null>(null);
  const latest = useRef(props);
  const [ready, setReady] = useState(false);
  const [following, setFollowing] = useState(false);
  const [streets, setStreets] = useState<StreetState>("loading");
  const [failed, setFailed] = useState(false);

  useEffect(() => { latest.current = props; controller.current?.update(props); }, [props]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setReady(false);
    setFailed(false);
    setFollowing(false);
    setStreets("loading");
    void import("./streetMap").then(({ mountStreetMap }) => {
      if (cancelled || !host.current) return;
      controller.current = mountStreetMap(host.current, latest.current, setFollowing, setStreets);
      setReady(true);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; controller.current?.destroy(); controller.current = null; };
  }, [active]);

  const stopLabel = props.stopIsHistorical ? "Last confirmed stop" : "Your stop";
  const description = `${props.route.routeLabel}. ${stopLabel}, ${props.route.assignedStop.label}, is marked. ${props.position
    ? `${props.busLabel}'s ${props.dimBus ? "last known" : "latest"} position is shown. ${props.positionAge ?? ""}`
    : "No bus position is shown."}`;
  const followLabel = props.dimBus ? "Show last position" : "Follow bus";
  return (
    <figure className="stack street-figure" data-renderer={failed ? "failed" : ready ? "ready" : "loading"} data-streets={streets}>
      <div className="street-map-frame">
        <div ref={host} className="street-map" role="region" aria-label={`Street map. ${description}`} hidden={failed} />
        {failed && <RouteDiagram route={props.route} position={props.position} dimBus={props.dimBus}
          busLabel={props.busLabel} stopLabel={stopLabel} />}
      </div>
      <div className="street-map-controls" role="group" aria-label="Map controls">
        <div className="street-map-zoom">
          <button className="btn" type="button" aria-label="Zoom in" disabled={!active || !ready || failed} onClick={() => controller.current?.zoom(1)}>+</button>
          <button className="btn" type="button" aria-label="Zoom out" disabled={!active || !ready || failed} onClick={() => controller.current?.zoom(-1)}>−</button>
        </div>
        <button className="btn" type="button" disabled={!active || !ready || failed} onClick={() => controller.current?.fit()}>View route</button>
        {props.position && <button className="btn" type="button" disabled={!active || !ready || failed} aria-pressed={following}
          onClick={() => controller.current?.follow()}>{followLabel}</button>}
      </div>
      <div className="street-map-note small muted" role="status">
        {failed ? <>Street map couldn't start. The approved route diagram is shown.</>
          : streets === "loading" ? "Loading streets… The approved route and trip details remain available."
          : streets === "partial" || streets === "unavailable" ? <>Street tiles {streets === "partial" ? "partly" : ""} unavailable. The approved route and last reported position remain shown. <button className="btn" type="button"
            onClick={() => controller.current?.retryTiles()}>Retry streets</button></> : null}
      </div>
      <figcaption className="legend">
        <span><i className="swatch swatch-line swatch-route" aria-hidden /> Approved route</span>
        <span><i className="swatch swatch-stop" aria-hidden /> {stopLabel}: {props.route.assignedStop.label}</span>
        {props.position && <span><i className={`swatch swatch-bus${props.dimBus ? " dim" : ""}`} aria-hidden />
          {props.dimBus ? "Last known bus position" : props.busLabel}{props.positionAge ? ` · ${props.positionAge}` : ""}</span>}
      </figcaption>
    </figure>
  );
}
