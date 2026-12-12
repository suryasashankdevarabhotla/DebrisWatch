import { useEffect, useMemo, useRef, useState } from "react";
import * as C from "cesium";
import {
  readWorld,
  intervalText,
  type Frame,
  type Satellite,
  type WorldEvent,
  type Snapshot,
} from "../engine/world";
import { HealthReport, useHealthFeed, type Report } from "./HealthAlerts";
import { MissionCard } from "./MissionCard";
import { json2satrec, propagate, eciToEcf, gstime } from "satellite.js";
import "../styles/world.css";
import { ImpactEstimate } from "./ImpactEstimate";

function position(
  xyz: Float64Array,
  offset: number,
  result = new C.Cartesian3(),
) {
  return C.Cartesian3.fromElements(
    xyz[offset],
    xyz[offset + 1],
    xyz[offset + 2],
    result,
  );
}
const eventKey = (e: WorldEvent) => [e.a, e.b, e.utc].join("/");
function FeedStamp({ stamp }: { stamp?: string }) {
  return (
    <>
      {stamp
        ? new Date(stamp).toISOString().replace("T", " ").slice(0, 19) + " UTC"
        : "loading…"}
    </>
  );
}
type Page =
  | "Options"
  | "Find a satellite"
  | "Alerts"
  | "Display"
  | "Sources"
  | "Encounter lab";
type DashboardProps = {
  openLab: (id: string, use2dMode?: boolean) => void;
  dialog: (kind: "install" | "attribution" | "custom-tle") => void;
};
const standardDot = C.Color.fromCssColorString("#89e6ff").withAlpha(0.78);
function fit(v: C.Viewer) {
  const frustum = v.camera.frustum as C.PerspectiveFrustum;
  const aspect = v.canvas.clientWidth / Math.max(1, v.canvas.clientHeight);
  const half = Math.atan(
    Math.tan((frustum.fovy ?? Math.PI / 3) / 2) * Math.min(1, aspect) * 0.72,
  );
  const distance = 6378137 / Math.sin(half);
  v.camera.cancelFlight();
  v.camera.setView({
    destination: C.Cartesian3.fromDegrees(77, 19, distance - 6378137),
  });
  v.scene.requestRender();
}
function forecast(s: Satellite, time: number) {
  const rec = json2satrec(s);
  const path: C.Cartesian3[] = [];
  for (let i = 0; i <= 60; i++) {
    const date = new Date(time + i * 30000);
    const state = propagate(rec, date);
    if (!state?.position) return [];
    const pos = eciToEcf(state.position, gstime(date));
    if (!Number.isFinite(pos.x + pos.y + pos.z)) return [];
    path.push(new C.Cartesian3(pos.x * 1000, pos.y * 1000, pos.z * 1000));
  }
  return path;
}
export function WorldGlobe({ openLab, dialog }: DashboardProps) {
  const [page, setPage] = useState<Page | null>(null);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [paths, setPaths] = useState(true);
  const [hasPath, setHasPath] = useState(false);
  const [preferLeft, setPreferLeft] = useState(false);
  const [size, setSize] = useState(2.1);
  const [test, setTest] = useState<Report | null>(null);
  const [filter, setFilter] = useState<number | null>(null);
  const [ack, setAck] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(sessionStorage.getItem("dw-ack") || "[]"));
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem("dw-ack", JSON.stringify([...ack].slice(-200)));
    } catch {
      /* Storage may be unavailable. */
    }
  }, [ack]);
  const feed = useHealthFeed();
  const menuButton = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const home = useRef(true);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const changed = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", changed);
    const controller = new AbortController();
    fetch("/data/mission-types.json", { signal: controller.signal })
      .then((r) => r.json())
      .then(setRoles)
      .catch(() => {});
    return () => {
      controller.abort();
      document.removeEventListener("fullscreenchange", changed);
    };
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (page) {
          setPage(null);
          menuButton.current?.focus();
        } else {
          pin(null);
          setHover(null);
        }
      }
      if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setPage("Find a satellite");
      }
    }
    function outside(e: PointerEvent) {
      if (
        !menu.current?.contains(e.target as Node) &&
        !menuButton.current?.contains(e.target as Node)
      )
        setPage(null);
    }
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, [page]);
  const [catalog, setCatalog] = useState<Snapshot<Satellite> | null>(null);
  const [events, setEvents] = useState<Snapshot<WorldEvent> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState(""),
    [pinned, pin] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null),
    [current, setCurrent] = useState(Date.now);
  const [frame, setFrame] = useState<Frame | null>(null),
    [webgl, setWebgl] = useState(true);
  const [selectedEvent, selectEvent] = useState<WorldEvent | null>(null);
  const host = useRef<HTMLDivElement>(null),
    viewer = useRef<C.Viewer | null>(null);
  const layer = useRef<C.PointPrimitiveCollection | null>(null);
  const previousMark = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    async function load<T>(kind: string, apply: (s: Snapshot<T>) => void) {
      try {
        const s = await readWorld<T>(kind, ac.signal);
        if (!ac.signal.aborted) {
          apply(s);
          setErrors((e) => ({ ...e, [kind]: "" }));
        }
      } catch {
        if (!ac.signal.aborted)
          setErrors((e) => ({ ...e, [kind]: `Could not update ${kind}.` }));
      }
    }
    function refresh() {
      void load<Satellite>("catalog", (s) =>
        setCatalog((old) => (old?.captured === s.captured ? old : s)),
      );
      void load<WorldEvent>("events", (s) =>
        setEvents((old) => (old?.captured === s.captured ? old : s)),
      );
    }
    refresh();
    const first = setTimeout(refresh, 55000),
      periodic = setInterval(refresh, 15 * 60000);
    const tick = setInterval(() => setCurrent(Date.now()), 1000);
    return () => {
      ac.abort();
      clearInterval(periodic);
      clearTimeout(first);
      clearInterval(tick);
    };
  }, []);
  useEffect(() => {
    if (!host.current) return;
    let v: C.Viewer;
    try {
      v = new C.Viewer(host.current, {
        timeline: false,
        animation: false,
        baseLayer: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        selectionIndicator: false,
        infoBox: false,
        fullscreenButton: false,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
      });
    } catch {
      setWebgl(false);
      return;
    }
    viewer.current = v;
    setReady(true);
    v.scene.globe.baseColor = C.Color.fromCssColorString("#173853");
    v.scene.backgroundColor = C.Color.fromCssColorString("#030914");
    if (v.scene.sun) v.scene.sun.show = false;
    if (v.scene.moon) v.scene.moon.show = false;
    v.scene.globe.depthTestAgainstTerrain = true;
    v.scene.globe.enableLighting = false;
    v.scene.globe.showGroundAtmosphere = true;
    v.scene.globe.atmosphereLightIntensity = 7;
    v.scene.screenSpaceCameraController.minimumZoomDistance = 180000;
    v.scene.screenSpaceCameraController.maximumZoomDistance = 150000000;
    v.scene.screenSpaceCameraController.enableTilt = false;
    fit(v);
    const resize = new ResizeObserver(() => {
      v.resize();
      if (home.current) fit(v);
    });
    resize.observe(host.current);
    const interact = () => {
      home.current = false;
      setHover(null);
    };
    v.canvas.addEventListener("wheel", interact);
    v.canvas.addEventListener("pointerdown", interact);
    void C.SingleTileImageryProvider.fromUrl("/earth.jpg")
      .catch(() =>
        C.TileMapServiceImageryProvider.fromUrl(
          "/cesium/Assets/Textures/NaturalEarthII",
          { maximumLevel: 2 },
        ),
      )
      .then((provider) => {
        if (!v.isDestroyed()) {
          const imagery = v.imageryLayers.addImageryProvider(provider);
          imagery.brightness = 0.92;
          imagery.contrast = 1.08;
          v.scene.requestRender();
        }
      })
      .catch(() => {});
    const pick = (pos: C.Cartesian2, width: number) => {
      const id = v.scene.pick(pos, width, width)?.id;
      return typeof id === "number" ? id : null;
    };
    let lastHover: { id: number; pos: C.Cartesian2 } | null = null;
    const handler = new C.ScreenSpaceEventHandler(v.scene.canvas);
    let timer: ReturnType<typeof setTimeout>;
    const leave = () => {
      lastHover = null;
      clearTimeout(timer);
      setHover(null);
    };
    handler.setInputAction((m: C.ScreenSpaceEventHandler.MotionEvent) => {
      clearTimeout(timer);
      if (!window.matchMedia("(hover: hover)").matches) return;
      const pos = C.Cartesian2.clone(m.endPosition);
      timer = setTimeout(() => {
        const id = pick(pos, 7);
        lastHover = id === null ? null : { id, pos };
        setHover(id);
        if (id !== null) setAnchor({ x: pos.x, y: pos.y });
      }, 65);
    }, C.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((m: C.ScreenSpaceEventHandler.PositionedEvent) => {
      const hovered =
        lastHover && C.Cartesian2.distance(lastHover.pos, m.position) < 5
          ? lastHover.id
          : null;
      leave();
      pin(
        hovered ??
          pick(
            m.position,
            window.matchMedia("(pointer: coarse)").matches ? 19 : 9,
          ),
      );
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    v.scene.canvas.addEventListener("pointerleave", leave);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      handler.destroy();
      v.canvas.removeEventListener("pointerleave", leave);
      v.canvas.removeEventListener("wheel", interact);
      v.canvas.removeEventListener("pointerdown", interact);
      viewer.current = null;
      v.destroy();
    };
  }, []);
  useEffect(() => {
    if (!catalog) return;
    pin(null);
    setHover(null);
    setFrame(null);
    const worker = new Worker(
      new URL("../engine/world.worker.ts", import.meta.url),
      { type: "module" },
    );
    let timer: ReturnType<typeof setTimeout>;
    worker.onmessage = ({ data }: { data: Frame }) => {
      setFrame(data);
      timer = setTimeout(() => worker.postMessage({ time: Date.now() }), 5000);
    };
    worker.onerror = () =>
      setErrors((e) => ({ ...e, worker: "Orbit calculation unavailable." }));
    worker.postMessage({ rows: catalog.rows, time: Date.now() });
    return () => {
      clearTimeout(timer);
      worker.terminate();
    };
  }, [catalog]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !catalog || !ready) return;
    const points = v.scene.primitives.add(
      new C.PointPrimitiveCollection(),
    ) as C.PointPrimitiveCollection;
    layer.current = points;
    previousMark.current = null;
    catalog.rows.forEach((_, i) =>
      points.add({ id: i, show: false, pixelSize: 2.1, color: standardDot }),
    );
    return () => {
      layer.current = null;
      if (!v.isDestroyed()) v.scene.primitives.remove(points);
    };
  }, [catalog, ready]);
  useEffect(() => {
    const points = layer.current;
    if (!frame || !points || points.length !== frame.xyz.length / 3) return;
    const p = new C.Cartesian3();
    for (let i = 0; i < points.length; i++) {
      const dot = points.get(i),
        offset = i * 3;
      dot.show = Number.isFinite(frame.xyz[offset]);
      if (dot.show) dot.position = position(frame.xyz, offset, p);
    }
    viewer.current?.scene.requestRender();
  }, [frame, ready]);
  useEffect(() => {
    const points = layer.current;
    if (!points) return;
    for (let i = 0; i < points.length; i++) points.get(i).pixelSize = size;
    viewer.current?.scene.requestRender();
  }, [size, ready, catalog]);
  const active = page ? null : (pinned ?? hover);
  useEffect(() => {
    const points = layer.current;
    if (!points) return;
    const last = previousMark.current;
    if (last !== null && last < points.length) {
      points.get(last).pixelSize = size;
      points.get(last).color = standardDot;
    }
    if (active !== null && active < points.length) {
      points.get(active).pixelSize = 11;
      points.get(active).color = C.Color.YELLOW;
    }
    previousMark.current = active;
    viewer.current?.scene.requestRender();
  }, [active, ready, catalog, size]);
  const sat = active === null ? null : catalog?.rows[active];
  useEffect(() => {
    const v = viewer.current;
    setHasPath(false);
    if (
      !paths ||
      !sat ||
      !v ||
      !frame ||
      active === null ||
      !Number.isFinite(frame.xyz[active * 3])
    )
      return;
    const positions = forecast(sat, frame.time);
    if (positions.length < 2) return;
    const next = C.SceneTransforms.worldToWindowCoordinates(
      v.scene,
      positions[6],
    );
    const origin = C.SceneTransforms.worldToWindowCoordinates(
      v.scene,
      positions[0],
    );
    setPreferLeft(!!next && !!origin && next.x > origin.x);
    const track = v.entities.add({
      polyline: {
        positions,
        arcType: C.ArcType.NONE,
        width: 2.3,
        material: C.Color.fromCssColorString("#ffe38b"),
      },
    });
    setHasPath(true);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.entities.remove(track);
        v.scene.requestRender();
      }
    };
  }, [sat, paths, frame, active]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !catalog) return [];
    const ids: number[] = [];
    for (let i = 0; i < catalog.rows.length && ids.length < 12; i++) {
      const r = catalog.rows[i];
      if (
        r.OBJECT_NAME.toLowerCase().includes(q) ||
        Number(r.NORAD_CAT_ID) === Number(q)
      )
        ids.push(i);
    }
    return ids;
  }, [query, catalog]);
  const upcoming = useMemo(
    () =>
      events?.rows.filter((e) => {
        const t = Date.parse(e.utc);
        return t >= current && t <= current + 86400000;
      }) ?? [],
    [events, current],
  );
  const related =
    filter !== null
      ? upcoming.filter((e) => e.a === filter || e.b === filter)
      : upcoming;
  const latestEvent = events?.rows[events.rows.length - 1];
  const coverageEnded = !!latestEvent && Date.parse(latestEvent.utc) < current;
  const ev =
    (selectedEvent &&
      related.find((e) => eventKey(e) === eventKey(selectedEvent))) ||
    related[0];
  function focus(i: number) {
    setPage(null);
    pin(i);
    setHover(null);
    selectEvent(null);
    if (!frame || !Number.isFinite(frame.xyz[3 * i])) return;
    const point = position(frame.xyz, i * 3);
    home.current = false;
    viewer.current?.camera.flyToBoundingSphere(new C.BoundingSphere(point, 1), {
      duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 0.7,
      offset: new C.HeadingPitchRange(0, -1.48, 4800000),
    });
  }
  const reports = [...(test ? [test] : []), ...(feed?.reports ?? [])].filter(
    (r) => Date.parse(r.expires) > current && Date.parse(r.observed) <= current,
  );
  const healthKey = (r: Report) =>
    [r.norad_id, r.issue, r.source, r.observed].join("/");
  const issue =
    reports.find((r) => r.norad_id !== 0 && !ack.has(healthKey(r))) ??
    reports.find((r) => !ack.has(healthKey(r)));
  const urgent = upcoming.find(
    (e) =>
      Date.parse(e.utc) - current <= 3600000 &&
      e.km <= 0.1 &&
      !ack.has(eventKey(e)) &&
      events &&
      current >= Date.parse(events.captured) &&
      current - Date.parse(events.captured) < 86400000,
  );
  const notice =
    issue && (issue.norad_id !== 0 || !urgent)
      ? {
          id: healthKey(issue),
          title: issue.norad_id
            ? "Operator alert · " + issue.norad_id
            : "Simulation · DEMO-1",
          message: issue.issue || "Measurement outside limits",
          idFilter: issue.norad_id,
        }
      : urgent
        ? {
            id: eventKey(urgent),
            title: "Close approach for review",
            message:
              urgent.nameA +
              " / " +
              urgent.nameB +
              " · " +
              Math.round(urgent.km * 1000) +
              " m · " +
              urgent.utc.slice(11, 19) +
              " UTC",
            idFilter: null,
          }
        : null;
  function alerts(id: number | null = null, event: WorldEvent | null = null) {
    setFilter(id);
    selectEvent(event);
    setPage("Alerts");
  }
  function dismiss(id: string) {
    setAck((old) => new Set([...old, id]));
  }
  function simulate() {
    setPage(null);
    setTest({
      norad_id: 0,
      source: "Local test",
      observed: new Date().toISOString(),
      expires: new Date(Date.now() + 120000).toISOString(),
      issue: "Battery temperature above limit",
      cause: null,
      estimated_damage_inr: null,
      parameters: [
        {
          name: "Battery temperature",
          value: 47,
          unit: "°C",
          upper: 40,
          lower: null,
        },
      ],
    });
  }
  function reset() {
    setPage(null);
    pin(null);
    setHover(null);
    home.current = true;
    const v = viewer.current;
    if (v) fit(v);
  }
  function openDialog(which: Parameters<DashboardProps["dialog"]>[0]) {
    setPage(null);
    dialog(which);
  }
  const alarmCount =
    reports.filter((r) => !ack.has(healthKey(r))).length + (urgent ? 1 : 0);
  return (
    <main className="world">
      <div
        ref={host}
        className={
          pinned !== null && !page ? "world-canvas inspecting" : "world-canvas"
        }
        aria-label="Interactive satellite globe"
      />
      <div className="brand-lockup">
        <img src="/icons/icon.svg" alt="" />
        <strong>
          Debris<span>Watch</span>
        </strong>
      </div>
      <div className="world-tools">
        <time>
          {new Date(current).toISOString().slice(11, 19)} <span>UTC</span>
        </time>
        <button
          ref={menuButton}
          aria-label="Options"
          aria-expanded={!!page}
          aria-controls="world-options"
          className="glass options-button"
          title="Options"
          onClick={() => setPage(page ? null : "Options")}
        >
          <span aria-hidden="true">•••</span>
          {!!alarmCount && <i />}
        </button>
      </div>
      {!webgl && (
        <div className="glass world-nogl" role="region" aria-label="2D Fallback Notice">
          <p>
            3D WebGL is unavailable on this device. Open Options to search the catalogue or switch to the 2D replay view.
          </p>
          <button
            type="button"
            className="action"
            onClick={() => openLab("public-tle-catalog", true)}
          >
            Open 2D fallback replay
          </button>
        </div>
      )}
      {notice && page !== "Alerts" && (
        <section
          className={
            "glass emergency " +
            (notice.idFilter !== null ? "health" : "approach")
          }
          role="alert"
        >
          <button
            onClick={() =>
              alerts(
                notice.idFilter,
                notice.idFilter !== null ? null : (urgent ?? null),
              )
            }
          >
            <strong>{notice.title}</strong>
            <span>{notice.message}</span>
          </button>
          <button
            aria-label="Acknowledge alert"
            onClick={() => dismiss(notice.id)}
          >
            ×
          </button>
        </section>
      )}
      <footer className="world-footer">
        <div>
          <b>{frame ? frame.count.toLocaleString("en-US") : "…"}</b> satellites{" "}
          <span>·</span> {catalog ? "Predicted positions" : "Loading catalogue"}
        </div>
        <span className="hint">
          {matchMedia("(pointer: coarse)").matches
            ? "Tap to inspect"
            : "Hover to inspect · Click to pin"}
        </span>
      </footer>
      {active !== null && sat && (
        <MissionCard
          key={sat.NORAD_CAT_ID}
          index={active}
          sat={sat}
          frame={frame}
          hasPath={hasPath}
          code={roles[sat.OBJECT_ID]}
          anchor={anchor}
          preferLeft={preferLeft}
          pinned={pinned !== null}
          close={() => {
            pin(null);
            setHover(null);
          }}
          showAlerts={() => alerts(Number(sat.NORAD_CAT_ID))}
        />
      )}
      {page && (
        <aside
          ref={menu}
          id="world-options"
          className="world-menu glass"
          aria-label={page}
        >
          <div className="menu-heading">
            {page !== "Options" && (
              <button
                aria-label="Back to options"
                onClick={() => setPage("Options")}
              >
                ‹
              </button>
            )}
            <h2>{page}</h2>
            <button aria-label="Close options" onClick={() => setPage(null)}>
              ×
            </button>
          </div>
          {page === "Options" && (
            <>
              <button onClick={() => setPage("Find a satellite")}>
                Satellite search <kbd>/</kbd>
              </button>
              <button onClick={() => alerts()}>
                Alerts &amp; satellite health <span>{alarmCount || "›"}</span>
              </button>
              <button onClick={reset}>Show whole Earth</button>
              <button onClick={() => setPage("Encounter lab")}>
                Collision analysis &amp; simulation <span>›</span>
              </button>
              <button onClick={() => openDialog("custom-tle")}>
                Custom TLE upload
              </button>
              <button onClick={() => setPage("Display")}>
                Display &amp; trajectory <span>›</span>
              </button>
              {document.fullscreenEnabled && (
                <button
                  onClick={async () => {
                    try {
                      if (full) await document.exitFullscreen();
                      else await document.documentElement.requestFullscreen();
                      setPage(null);
                    } catch {
                      setFullscreenError(true);
                    }
                  }}
                >
                  {full ? "Exit full screen" : "Full screen"}
                </button>
              )}
              {fullscreenError && (
                <small role="status">
                  Use your browser’s full-screen control.
                </small>
              )}
              <button onClick={() => setPage("Sources")}>
                Data &amp; sources <span>›</span>
              </button>
              <button onClick={() => openDialog("install")}>
                Install &amp; offline status
              </button>
            </>
          )}
          {page === "Find a satellite" && (
            <>
              <input
                autoFocus
                type="search"
                value={query}
                aria-label="Satellite name or NORAD ID"
                placeholder="Name or NORAD ID"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches.length) focus(matches[0]);
                }}
              />
              {(query
                ? matches
                : [25544, 20580, 42063]
                    .map(
                      (id) =>
                        catalog?.rows.findIndex(
                          (s) => Number(s.NORAD_CAT_ID) === id,
                        ) ?? -1,
                    )
                    .filter((i) => i >= 0)
              ).map((i) => (
                <button key={i} onClick={() => focus(i)}>
                  {catalog?.rows[i].OBJECT_NAME}
                  <span>{catalog?.rows[i].NORAD_CAT_ID}</span>
                </button>
              ))}
              {query && !matches.length && (
                <p>
                  {catalog ? "No matching satellite" : "Loading catalogue…"}
                </p>
              )}
            </>
          )}
          {page === "Encounter lab" && (
            <>
              <button onClick={() => openLab("replay-1-harmless-crossing")}>
                Harmless crossing
              </button>
              <button onClick={() => openLab("replay-2-critical-conjunction")}>
                Critical conjunction
              </button>
              <button onClick={() => openLab("replay-3-degraded-tracking")}>
                Degraded tracking
              </button>
              <button onClick={() => openLab("public-tle-catalog")}>
                Public catalogue replay
              </button>
              <button onClick={() => openLab("public-tle-catalog", true)}>
                2D Canvas fallback replay
              </button>
              <p>
                Compare approaches, playback charts and simulated manoeuvres in
                the lab.
              </p>
            </>
          )}
          {page === "Display" && (
            <>
              <label>
                Marker size · {size.toFixed(1)} px
                <input
                  type="range"
                  min="1"
                  max="6"
                  step=".1"
                  value={size}
                  onChange={(e) => setSize(+e.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={paths}
                  onChange={() => setPaths((v) => !v)}
                />{" "}
                Show 30-minute trajectory
              </label>
              <button onClick={reset}>Show whole Earth</button>
            </>
          )}
          {page === "Sources" && (
            <>
              <p>
                CelesTrak active catalogue ·{" "}
                {catalog?.rows.length.toLocaleString()} records
                <br />
                Fetched <FeedStamp stamp={catalog?.captured} />
              </p>
              <p>
                SGP4 positions predicted for{" "}
                <FeedStamp
                  stamp={frame ? new Date(frame.time).toISOString() : undefined}
                />
                . Accuracy can decline as elements age.
              </p>
              <p>
                Mission categories adapted from Jonathan McDowell’s{" "}
                <a
                  href="https://planet4589.org/space/gcat/"
                  target="_blank"
                  rel="noreferrer"
                >
                  GCAT
                </a>{" "}
                (CC BY). Descriptions summarise the role of each mission class.
              </p>
              <p>Blue Marble · NASA Earth Observatory. Globe · CesiumJS.</p>
              <button onClick={() => openDialog("attribution")}>
                Methods &amp; credits
              </button>
            </>
          )}
          {page === "Alerts" && (
            <>
              {filter !== null && (
                <button onClick={() => alerts()}>
                  Show all alerts{" "}
                  <span>{filter ? "NORAD " + filter : "Demo"}</span>
                </button>
              )}
              <h3>Spacecraft health</h3>
              <p>
                {feed?.connected
                  ? "Operator feed connected"
                  : "Operator telemetry unavailable"}
              </p>
              {reports
                .filter((r) => filter === null || r.norad_id === filter)
                .map((r) => (
                  <div key={healthKey(r)}>
                    <HealthReport report={r} />
                    {!ack.has(healthKey(r)) && (
                      <button
                        className="action"
                        onClick={() => dismiss(healthKey(r))}
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                ))}
              <button onClick={simulate}>Test dashboard alert</button>
              <h3>Published close approaches</h3>
              <p>
                {coverageEnded
                  ? "Snapshot expired. Updated screening data needed."
                  : events
                    ? related.length + " in the next 24 hours"
                    : "Loading screenings…"}
              </p>
              {ev && (
                <>
                  <select
                    aria-label="Choose encounter"
                    value={eventKey(ev)}
                    onChange={(e) =>
                      selectEvent(
                        related.find((v) => eventKey(v) === e.target.value) ??
                          null,
                      )
                    }
                  >
                    {related.map((e) => (
                      <option key={eventKey(e)} value={eventKey(e)}>
                        {e.utc.slice(11, 19)}Z · {e.nameA} / {e.nameB}
                      </option>
                    ))}
                  </select>
                  <article className="world-event">
                    <strong>
                      {ev.nameA} / {ev.nameB}
                    </strong>
                    <p>
                      Predicted separation {ev.km.toFixed(3)} km · relative
                      speed {ev.speed.toFixed(3)} km/s
                    </p>
                    <p>
                      <FeedStamp stamp={ev.utc} />
                      <br />
                      {intervalText((Date.parse(ev.utc) - current) / 1000)}{" "}
                      remaining
                    </p>
                    <ImpactEstimate key={eventKey(ev)} />
                  </article>
                  {[ev.a, ev.b].map((id) => {
                    const i =
                      catalog?.rows.findIndex(
                        (s) => Number(s.NORAD_CAT_ID) === id,
                      ) ?? -1;
                    return i >= 0 ? (
                      <button key={id} onClick={() => focus(i)}>
                        Inspect NORAD {id}
                      </button>
                    ) : null;
                  })}
                  {!ack.has(eventKey(ev)) && (
                    <button onClick={() => dismiss(eventKey(ev))}>
                      Acknowledge approach
                    </button>
                  )}
                </>
              )}
              <small>
                SOCRATES · ≤1 km separation, ≥1 km/s relative speed. Fetched{" "}
                <FeedStamp stamp={events?.captured} />. The dashboard flags
                forecasts within 100 m in the next hour from feeds under 24 h
                old. These are review alerts, not confirmed impacts.
              </small>
            </>
          )}
        </aside>
      )}
      {Object.values(errors)
        .filter(Boolean)
        .map((e) => (
          <p className="feed-error" role="status" key={e}>
            {e}
          </p>
        ))}
    </main>
  );
}
