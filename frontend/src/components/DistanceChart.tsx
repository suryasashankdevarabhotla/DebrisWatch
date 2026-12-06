import { useMemo } from "react";
import { formatClockShort, interpolateSeparationKm } from "../engine/math";
import type { ConjunctionAlert, ManeuverOption } from "../types/api";

interface DistanceChartProps {
  windowStartUtc: string;
  durationS: number;
  alert: ConjunctionAlert | null;
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  onScrub: (offsetS: number) => void;
}

export function DistanceChart({
  windowStartUtc,
  durationS,
  alert,
  selectedOption,
  clockOffsetS,
  onScrub,
}: DistanceChartProps) {
  const width = 560;
  const height = 112;
  const padL = 46;
  const padR = 14;
  const padT = 12;
  const padB = 22;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const { baselinePath, maneuverPath, yMax, tcaX, cursorX, currDist, postDist } = useMemo(() => {
    if (!alert || alert.separation_series.length === 0) {
      return {
        baselinePath: "",
        maneuverPath: "",
        yMax: 100,
        tcaX: null as number | null,
        cursorX: padL,
        currDist: null as number | null,
        postDist: null as number | null,
      };
    }
    const base = alert.separation_series;
    const alt =
      selectedOption && !selectedOption.is_baseline && selectedOption.post_separation_series.length > 0
        ? selectedOption.post_separation_series
        : null;

    // Focus Y scale cleanly around the encounter dip (cap at reasonable 100 km unless harmless crossing > 1000 km)
    const minSep = Math.min(...base.map((p) => p.distance_km));
    const maxObserved = Math.max(...base.map((p) => p.distance_km));
    const capY = minSep > 500 ? maxObserved * 1.08 : Math.min(Math.max(25, minSep * 8 + 12), maxObserved * 1.05);

    const toX = (t: number) => padL + (Math.max(0, Math.min(durationS, t)) / Math.max(1, durationS)) * innerW;
    const toY = (d: number) => {
      const clamped = Math.min(capY, Math.max(0, d));
      return padT + innerH - (clamped / Math.max(1e-3, capY)) * innerH;
    };

    const buildPath = (pts: Array<{ t_offset_s: number; distance_km: number }>) =>
      pts
        .map((p, idx) => `${idx === 0 ? "M" : "L"}${toX(p.t_offset_s).toFixed(1)},${toY(p.distance_km).toFixed(1)}`)
        .join(" ");

    return {
      baselinePath: buildPath(base),
      maneuverPath: alt ? buildPath(alt) : "",
      yMax: capY,
      tcaX: toX(alert.tca_offset_s),
      cursorX: toX(clockOffsetS),
      currDist: interpolateSeparationKm(base, clockOffsetS),
      postDist: alt ? interpolateSeparationKm(alt, clockOffsetS) : null,
    };
  }, [alert, clockOffsetS, durationS, innerH, innerW, selectedOption]);

  const handlePointer = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xPx = ((e.clientX - rect.left) / rect.width) * width;
    const frac = Math.max(0, Math.min(1, (xPx - padL) / innerW));
    onScrub(Math.round(frac * durationS));
  };

  return (
    <figure className="distance-chart-card">
      <div className="chart-header-row">
        <figcaption className="chart-title">
          Distance vs. Time (UTC) ·{" "}
          {alert ? (
            <span>
              {alert.primary_id} vs {alert.secondary_id}
            </span>
          ) : (
            "Select an alert"
          )}
        </figcaption>
        <div className="chart-readout">
          <span className="chart-chip chart-chip-base">
            No Action: {currDist !== null ? `${currDist.toFixed(3)} km` : "—"}
          </span>
          {postDist !== null && selectedOption && (
            <span className="chart-chip chart-chip-alt">
              {selectedOption.label.split("·")[0].trim()}: {postDist.toFixed(3)} km
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="distance-chart-svg"
        role="img"
        aria-label="Separation distance versus UTC time chart; click to scrub simulation clock"
        onClick={handlePointer}
      >
        <line x1={padL} y1={padT} x2={padL} y2={padT + innerH} className="chart-axis" />
        <line x1={padL} y1={padT + innerH} x2={padL + innerW} y2={padT + innerH} className="chart-axis" />
        <line x1={padL} y1={padT + innerH * 0.5} x2={padL + innerW} y2={padT + innerH * 0.5} className="chart-grid" />

        <text x={padL - 6} y={padT + 8} textAnchor="end" className="chart-tick">
          {yMax >= 100 ? `${Math.round(yMax)}km` : `${yMax.toFixed(0)}km`}
        </text>
        <text x={padL - 6} y={padT + innerH} textAnchor="end" className="chart-tick">
          0 km
        </text>
        <text x={padL} y={height - 5} textAnchor="start" className="chart-tick">
          {formatClockShort(windowStartUtc, 0)}
        </text>
        <text x={padL + innerW} y={height - 5} textAnchor="end" className="chart-tick">
          {formatClockShort(windowStartUtc, durationS)}
        </text>

        {baselinePath && <path d={baselinePath} className="chart-line-base" />}
        {maneuverPath && <path d={maneuverPath} className="chart-line-alt" />}

        {tcaX !== null && (
          <g>
            <line x1={tcaX} y1={padT} x2={tcaX} y2={padT + innerH} className="chart-tca-line" />
            <text x={Math.min(width - 28, tcaX + 4)} y={padT + 10} className="chart-tca-label">
              TCA
            </text>
          </g>
        )}

        <line x1={cursorX} y1={padT} x2={cursorX} y2={padT + innerH} className="chart-cursor" />
      </svg>
    </figure>
  );
}
