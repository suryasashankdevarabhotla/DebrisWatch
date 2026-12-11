import { formatClockShort, formatDurationUnsigned } from "../engine/math";
import type { ViewMode } from "./GlobeView";

interface PlaybackBarProps {
  windowStartUtc: string;
  durationS: number;
  clockOffsetS: number;
  tcaOffsetS: number | null;
  isPlaying: boolean;
  speedMultiplier: number;
  viewMode: ViewMode;
  supportsAvoidance: boolean;
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  onScrub: (offsetS: number) => void;
  onJumpToTCA: () => void;
  onCompareOptions: () => void;
  onResetDemo: () => void;
  onViewModeChange: (mode: ViewMode) => void;
}

const SPEED_OPTIONS = [1, 15, 60, 180, 360];

export function PlaybackBar({
  windowStartUtc,
  durationS,
  clockOffsetS,
  tcaOffsetS,
  isPlaying,
  speedMultiplier,
  viewMode,
  supportsAvoidance,
  onTogglePlay,
  onSpeedChange,
  onScrub,
  onJumpToTCA,
  onCompareOptions,
  onResetDemo,
  onViewModeChange,
}: PlaybackBarProps) {
  const deltaToTca = tcaOffsetS !== null ? clockOffsetS - tcaOffsetS : null;
  const roundedDelta = deltaToTca !== null ? Math.round(deltaToTca) : null;

  let tcaBadgeText = "";
  if (deltaToTca !== null && roundedDelta !== null) {
    if (roundedDelta === 0) {
      tcaBadgeText = "At closest approach · 00:00:00";
    } else if (roundedDelta < 0) {
      tcaBadgeText = `Until TCA · -${formatDurationUnsigned(Math.abs(deltaToTca))}`;
    } else {
      tcaBadgeText = `Time since closest approach · +${formatDurationUnsigned(deltaToTca)}`;
    }
  }

  return (
    <section className="glass-panel playback-bar" aria-label="Simulation Clock and View Controls">
      <div className="playback-row-top">
        <div className="playback-buttons">
          <button
            type="button"
            className="btn-primary"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause simulation" : "Play simulation"}
          >
            <span aria-hidden="true">{isPlaying ? "❚❚" : "▶"}</span>{" "}
            {isPlaying ? "Pause" : "Play"}
          </button>

          <label className="speed-select-label">
            <span className="visually-hidden">Simulation playback speed</span>
            <select
              value={speedMultiplier}
              onChange={(e) => onSpeedChange(Number(e.target.value))}
              aria-label="Playback speed"
            >
              {SPEED_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>
          </label>

          <div className="view-switch" role="group" aria-label="3D Viewport Mode">
            <button
              type="button"
              className={`pill-btn ${viewMode === "globe" ? "is-active" : ""}`}
              aria-pressed={viewMode === "globe"}
              onClick={() => onViewModeChange("globe")}
            >
              Globe
            </button>
            <button
              type="button"
              className={`pill-btn ${viewMode === "encounter" ? "is-active" : ""}`}
              aria-pressed={viewMode === "encounter"}
              onClick={() => onViewModeChange("encounter")}
            >
              Encounter
            </button>
          </div>
        </div>

        <div className="clock-readout" aria-live="off">
          <span className="clock-utc">{formatClockShort(windowStartUtc, clockOffsetS)}</span>
          {tcaBadgeText && <span className="clock-tca">{tcaBadgeText}</span>}
        </div>

        <div className="playback-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onJumpToTCA}
            disabled={tcaOffsetS === null}
          >
            Jump to closest approach
          </button>
          {supportsAvoidance && (
            <button type="button" className="btn-secondary" onClick={onCompareOptions}>
              Compare options
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onResetDemo}>
            Reset
          </button>
        </div>
      </div>

      <div className="scrubber-row">
        <label htmlFor="sim-scrubber" className="visually-hidden">
          Simulation UTC time scrubber
        </label>
        <input
          id="sim-scrubber"
          type="range"
          min={0}
          max={durationS}
          step={1}
          value={Math.round(clockOffsetS)}
          onChange={(e) => onScrub(Number(e.target.value))}
          className="sim-scrubber"
        />
      </div>
    </section>
  );
}
