import { useEffect, useMemo, useRef, useState } from "react";
import { formatDataAge } from "../engine/math";
import type { CatalogObject } from "../types/api";

interface SearchDockProps {
  objects: CatalogObject[];
  selectedObjectId: string | null;
  plottedCount: number;
  catalogTotalCount: number;
  failedCount: number;
  sourceName: string;
  fetchUtc: string;
  currentClockUtc: string;
  isOfflineSnapshot: boolean;
  canGoBackView: boolean;
  alertsOpen: boolean;
  alertCount: number;
  isCompact: boolean;
  onSelectObject: (objectId: string) => void;
  onShowWholeEarth: () => void;
  onPreviousView: () => void;
  onToggleAlerts: () => void;
}

export function SearchDock({
  objects,
  selectedObjectId,
  plottedCount,
  catalogTotalCount,
  failedCount,
  sourceName,
  fetchUtc,
  currentClockUtc,
  isOfflineSnapshot,
  canGoBackView,
  alertsOpen,
  alertCount,
  isCompact,
  onSelectObject,
  onShowWholeEarth,
  onPreviousView,
  onToggleAlerts,
}: SearchDockProps) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const dockRef = useRef<HTMLDivElement | null>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return objects.slice(0, 8);
    const exactNorad: CatalogObject[] = [];
    const prefixOrSub: CatalogObject[] = [];
    for (const obj of objects) {
      const noradStr = obj.norad_id !== null && obj.norad_id !== undefined ? String(obj.norad_id) : "";
      const nameLow = obj.name.toLowerCase();
      const idLow = obj.object_id.toLowerCase();
      if (noradStr === q || idLow === q) {
        exactNorad.push(obj);
      } else if (nameLow.includes(q) || noradStr.includes(q) || idLow.includes(q)) {
        prefixOrSub.push(obj);
      }
    }
    return [...exactNorad, ...prefixOrSub].slice(0, 12);
  }, [objects, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  // Dismiss search dropdown on outside pointer click
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);

  const handleChoose = (obj: CatalogObject) => {
    setQuery(obj.norad_id ? `${obj.name} (${obj.norad_id})` : obj.name);
    setFocused(false);
    onSelectObject(obj.object_id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocused(true);
      setActiveIdx((i) => Math.min(matches.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocused(true);
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && matches.length > 0) {
      e.preventDefault();
      handleChoose(matches[Math.min(activeIdx, matches.length - 1)]);
    } else if (e.key === "Escape") {
      setFocused(false);
      e.currentTarget.blur();
    }
  };

  const showList = focused && query.trim().length > 0;
  const snapshotAgeText = fetchUtc ? formatDataAge(fetchUtc) : "Unknown age";

  return (
    <div ref={dockRef} className={`glass-search-dock ${isCompact ? "is-compact" : ""}`}>
      <div className="search-input-row">
        <label htmlFor="sat-search-input" className="visually-hidden">
          Search satellite by name or NORAD ID
        </label>
        <div className="search-field-wrap">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            id="sat-search-input"
            type="search"
            className="glass-input"
            placeholder="Search satellite name or NORAD (e.g. 25544)"
            value={query}
            onFocus={() => setFocused(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocused(true);
            }}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded={showList}
            aria-controls="sat-search-results"
            aria-autocomplete="list"
          />
        </div>

        <button
          type="button"
          className="glass-btn"
          onClick={onShowWholeEarth}
          title="Zoom out to inspect the whole Earth and full orbital catalog"
        >
          Show whole Earth
        </button>

        <button
          type="button"
          className="glass-btn"
          onClick={onPreviousView}
          disabled={!canGoBackView}
          title="Return to previous camera view"
        >
          ↺ Previous view
        </button>

        {!isCompact && (
          <button
            type="button"
            className={`glass-btn ${alertsOpen ? "is-active" : ""}`}
            aria-expanded={alertsOpen}
            onClick={onToggleAlerts}
          >
            Alerts ({alertCount})
          </button>
        )}
      </div>

      {showList && (
        <ul id="sat-search-results" role="listbox" className="search-results-list">
          {matches.map((obj, idx) => (
            <li key={obj.object_id} role="option" aria-selected={idx === activeIdx}>
              <button
                type="button"
                className={`search-result-btn ${idx === activeIdx ? "is-highlighted" : ""} ${
                  obj.object_id === selectedObjectId ? "is-selected" : ""
                }`}
                onClick={() => handleChoose(obj)}
              >
                <span className="search-res-main">
                  <strong>{obj.name}</strong>
                  <span className="search-res-id">
                    {obj.norad_id ? `NORAD ${obj.norad_id}` : obj.object_id}
                  </span>
                </span>
                <span className="search-res-meta">
                  {obj.object_type} · {obj.propagation_model}
                </span>
              </button>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="search-empty">No matching object in loaded catalogue.</li>
          )}
        </ul>
      )}

      <div className="provenance-strip" aria-label="Loaded orbital catalog status">
        <span>
          Plotted: <strong>{plottedCount}/{catalogTotalCount}</strong>
          {failedCount > 0 ? ` (${failedCount} skipped)` : ""}
        </span>
        <span>Source: {sourceName || "CelesTrak GP"}</span>
        <span>
          Snapshot: {fetchUtc ? fetchUtc.slice(0, 16).replace("T", " ") + "Z" : "—"} (
          {snapshotAgeText}
          {isOfflineSnapshot ? " · Offline cache" : " · Local snapshot"})
        </span>
        <span>Pos UTC: {currentClockUtc.slice(11, 19)}Z</span>
      </div>
    </div>
  );
}
