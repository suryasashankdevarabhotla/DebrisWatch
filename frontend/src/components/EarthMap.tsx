import { useEffect, useRef, useState, useMemo, type RefObject } from "react";
import * as C from "cesium";
import { drawLabels, BorderTiles, makeLines } from "../engine/atlas";
import {
  levels,
  findPlaces,
  localities,
  nearby,
  wantsStreets,
  type Place,
  type MapMode,
} from "../engine/geography";
import "../styles/atlas.css";

export function useEarthMap(
  viewer: RefObject<C.Viewer | null>,
  ready: boolean,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [lines, setLines] = useState<ReturnType<typeof makeLines> | null>(null);
  const [mode, setMode] = useState<MapMode>("Auto");
  const [borders, setBorders] = useState(true);
  const [names, setNames] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [marker, setMarker] = useState<Place | null>(null);
  const [tileFail, setTileFail] = useState(false);
  const [atlasFail, fail] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const wants = wantsStreets(mode, zoomed ? 0 : Infinity);
  const street = wants && online && !tileFail;
  useEffect(() => {
    const ac = new AbortController();
    const json = async (file: string) => {
      const res = await fetch("/atlas/" + file + ".json", {
        signal: ac.signal,
      });
      if (!res.ok) throw Error();
      return res.json();
    };
    json("places")
      .then(setPlaces)
      .catch(() => {
        if (!ac.signal.aborted) fail(true);
      });
    Promise.all([0, 1, 2].map((k) => json("line" + k)))
      .then((data) => setLines(makeLines(data)))
      .catch(() => {
        if (!ac.signal.aborted) fail(true);
      });
    const update = () => {
      setOnline(navigator.onLine);
      setTileFail(false);
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      ac.abort();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready) return;
    const changed = () =>
      setZoomed(v.camera.positionCartographic.height < 610000);
    changed();
    return v.scene.postRender.addEventListener(changed);
  }, [ready, viewer]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || !street) return;
    const provider = new C.OpenStreetMapImageryProvider({
      url: "https://tile.openstreetmap.org/",
      maximumLevel: 19,
      credit: new C.Credit("© OpenStreetMap contributors"),
    });
    let errors = 0;
    const tileReady = provider.requestImage.bind(provider);
    provider.requestImage = (x, y, z, request) => {
      const tile = tileReady(x, y, z, request);
      return tile?.then((image) => {
        errors = 0;
        return image;
      });
    };
    const stop = provider.errorEvent.addEventListener(() => {
      if (++errors >= 4) setTileFail(true);
    });
    const layer = v.imageryLayers.addImageryProvider(provider);
    layer.brightness = 0.97;
    v.scene.requestRender();
    return () => {
      stop();
      if (!v.isDestroyed()) {
        v.imageryLayers.remove(layer);
        v.scene.requestRender();
      }
    };
  }, [street, ready, viewer]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || !lines || !borders) return;
    const layer = v.imageryLayers.addImageryProvider(new BorderTiles(lines));
    layer.alpha = street ? 0.72 : 1;
    // Hide the generalized outlines at street scale.
    const adjust = () => {
      const h = v.camera.positionCartographic.height;
      layer.alpha =
        (street ? 0.72 : 1) * Math.max(0, Math.min(1, (h - 55000) / 60000));
    };
    adjust();
    const stop = v.scene.preRender.addEventListener(adjust);
    v.scene.requestRender();
    return () => {
      stop();
      if (!v.isDestroyed()) {
        v.imageryLayers.remove(layer);
        v.scene.requestRender();
      }
    };
  }, [ready, lines, borders, street, viewer]);
  const [closePlaces, setClosePlaces] = useState<Place[]>([]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || street || !names || !zoomed) {
      setClosePlaces([]);
      return;
    }
    let ac: AbortController | undefined;
    let last = "";
    const update = () => {
      const { longitude, latitude, height } = v.camera.positionCartographic;
      const x = C.Math.toDegrees(longitude),
        y = C.Math.toDegrees(latitude);
      const key =
        height > 135000 ? "far" : Math.round(x * 2) + "/" + Math.round(y * 2);
      if (last === key) return;
      last = key;
      ac?.abort();
      if (key === "far") {
        setClosePlaces([]);
        return;
      }
      ac = new AbortController();
      const signal = ac.signal;
      nearby(x, y, signal)
        .then((rows) => {
          if (!signal.aborted) setClosePlaces(rows);
        })
        .catch(() => {
          if (!signal.aborted) setClosePlaces([]);
        });
    };
    update();
    const stop = v.camera.moveEnd.addEventListener(update);
    return () => {
      stop();
      ac?.abort();
    };
  }, [viewer, ready, street, names, zoomed]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || !canvas.current) return;
    return drawLabels(
      v,
      canvas.current,
      places.concat(closePlaces),
      street,
      names,
      marker,
    );
  }, [ready, viewer, street, names, places, closePlaces, marker]);
  const [text, setText] = useState("");
  const [extra, setExtra] = useState<Place[]>([]);
  const [busy, setBusy] = useState(false);
  const [indexError, setIndexError] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    setExtra([]);
    setIndexError(false);
    setBusy(text.trim().length >= 2);
    const timer = setTimeout(() => {
      localities(text, ac.signal)
        .then((list) => {
          if (!ac.signal.aborted) setExtra(list);
        })
        .catch(() => {
          if (!ac.signal.aborted) setIndexError(true);
        })
        .finally(() => {
          if (!ac.signal.aborted) setBusy(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [text]);
  const matches = useMemo(
    () =>
      text.trim()
        ? findPlaces(text, places, extra)
        : ["India", "Andhra Pradesh", "Kakinada"].flatMap((s) =>
            places.filter((p) => p[0] === s),
          ),
    [places, text, extra],
  );
  function fly(p: Place) {
    const v = viewer.current;
    if (!v) return;
    const factor = Math.max(1, v.canvas.clientHeight / v.canvas.clientWidth);
    setMarker(p);
    v.camera.cancelFlight();
    v.camera.flyTo({
      destination: C.Cartesian3.fromDegrees(
        p[2],
        p[3],
        Math.min(22000000, p[6] * factor),
      ),
      duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 1.3,
    });
  }
  function zoom(dir: number) {
    const v = viewer.current;
    if (!v) return;
    const h = v.camera.positionCartographic.height;
    v.camera.cancelFlight();
    if (dir === 1) v.camera.zoomIn(Math.max(0, Math.min(h - 150, h * 0.53)));
    else v.camera.zoomOut(Math.max(0, Math.min(150000000 - h, h)));
    v.scene.requestRender();
  }
  const message =
    tileFail && wants
      ? "Street tiles unavailable"
      : !online && wants
        ? "Offline · globe only"
        : atlasFail
          ? "Atlas data unavailable"
          : null;
  return {
    canvas,
    mode,
    setMode,
    borders,
    setBorders,
    names,
    setNames,
    street,
    zoomed,
    marker,
    setMarker,
    text,
    setText,
    matches,
    busy,
    indexError,
    fly,
    zoom,
    message,
    retry: () => setTileFail(false),
  };
}
type Atlas = ReturnType<typeof useEarthMap>;
export function EarthMapMenu({
  map,
  select,
  reset,
}: {
  map: Atlas;
  select: (p: Place) => void;
  reset: () => void;
}) {
  return (
    <section className="map-pane">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (map.matches[0]) select(map.matches[0]);
        }}
      >
        <input
          aria-label="Search places"
          autoFocus
          type="search"
          value={map.text}
          placeholder="Place name or latitude, longitude"
          onChange={(e) => map.setText(e.target.value)}
        />
      </form>
      <div className="map-sub">
        {map.text ? "Results" : "Try a journey through India"}
      </div>
      <div className="place-results">
        {map.matches.map((p, i) => (
          <button key={p[0] + i} onClick={() => select(p)}>
            <span>
              {p[0]}
              <small>
                {levels[p[4]]}
                {p[1] ? " · " + p[1] : ""}
              </small>
            </span>
            <i aria-hidden>↗</i>
          </button>
        ))}
        {map.busy && <p>Finding places…</p>}
        {!map.busy && map.text && !map.matches.length && (
          <p>
            No place in the index. Try a shorter name or decimal coordinates.
          </p>
        )}
        {map.indexError && <p>Local place index unavailable.</p>}
      </div>
      <div className="map-sub">Map style</div>
      <div className="map-switch">
        {(["Auto", "Globe", "Streets"] as const).map((m) => (
          <button
            key={m}
            aria-pressed={map.mode === m}
            onClick={() => map.setMode(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <p>
        {map.mode === "Auto"
          ? "Zoom in to switch from space to the street map."
          : map.mode === "Globe"
            ? "Keep Earth imagery at all zoom levels. Fine details require Streets."
            : "Roads, place names and buildings appear where mapped."}
      </p>
      <label>
        <input
          type="checkbox"
          checked={map.names}
          onChange={() => map.setNames(!map.names)}
        />{" "}
        Globe names &amp; district labels
      </label>
      <label>
        <input
          type="checkbox"
          checked={map.borders}
          onChange={() => map.setBorders(!map.borders)}
        />{" "}
        Boundary overlays
      </label>
      <button className="atlas-return" onClick={reset}>
        Return to whole Earth
      </button>
      {map.message && (
        <button onClick={map.retry}>{map.message} · Retry</button>
      )}
      <small>
        Natural Earth · GeoNames · India districts (LGD, 2023). Zoomed-in
        streets use online OpenStreetMap tiles with built-in labels. Boundaries
        are approximate.
      </small>
    </section>
  );
}
export function AtlasTools({
  map,
  reset,
  open,
}: {
  map: Atlas;
  reset: () => void;
  open: () => void;
}) {
  return (
    <>
      <canvas ref={map.canvas} className="geo-labels" aria-hidden="true" />
      {(map.zoomed || map.marker || map.street) && (
        <div className="geo-controls glass">
          <button title="Find a place" aria-label="Find a place" onClick={open}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="10" cy="10" r="6" />
              <path d="M15 15l6 6" />
            </svg>
          </button>
          <button aria-label="Zoom in" onClick={() => map.zoom(1)}>
            +
          </button>
          <button aria-label="Zoom out" onClick={() => map.zoom(-1)}>
            −
          </button>
          <button
            aria-label="Return to whole Earth"
            title="Return to whole Earth"
            onClick={reset}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <circle cx="12" cy="12" r="9" />
              <ellipse cx="12" cy="12" rx="4" ry="9" />
              <path d="M3 12h18" />
            </svg>
          </button>
        </div>
      )}
      {map.marker && (
        <button
          className="geo-pin glass"
          onClick={() => map.setMarker(null)}
          aria-label="Clear place marker"
        >
          {map.marker[0]} · {levels[map.marker[4]]} ×
        </button>
      )}
      {map.message && (
        <div className="geo-message" role="status">
          {map.message}
        </div>
      )}
      {map.street && (
        <a
          className="geo-credit"
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors
        </a>
      )}
    </>
  );
}
