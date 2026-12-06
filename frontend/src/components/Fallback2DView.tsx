import { useEffect, useRef } from "react";
import { ecefToLatLonAltKm, interpolateVec3, solarSubpointDeg } from "../engine/math";
import type { ConjunctionAlert, ManeuverOption, ScenarioSimulationResult } from "../types/api";
import type { ViewMode } from "./GlobeView";

interface Fallback2DViewProps {
  scenario: ScenarioSimulationResult;
  selectedAlert: ConjunctionAlert | null;
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  viewMode: ViewMode;
  onSelectSecondary: (objectId: string) => void;
}

/**
 * Fully functional 2D Canvas fallback when WebGL is unavailable or 2D mode is toggled.
 * Draws the bundled Natural Earth II tiles, solar day/night terminator, ground tracks,
 * clickable object markers, and a zoomed RTN encounter diagram in Encounter mode.
 */
export function Fallback2DView({
  scenario,
  selectedAlert,
  selectedOption,
  clockOffsetS,
  viewMode,
  onSelectSecondary,
}: Fallback2DViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const earthImgRef = useRef<HTMLCanvasElement | null>(null);

  // Stitch level-1 Natural Earth II local tiles (4x2 = 1024x512) once for crisp offline 2D map
  useEffect(() => {
    let active = true;
    const offscreen = document.createElement("canvas");
    offscreen.width = 1024;
    offscreen.height = 512;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return;

    const loads: Promise<void>[] = [];
    for (let tx = 0; tx < 4; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        loads.push(
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              // TMS ty=1 is northern hemisphere, ty=0 is southern hemisphere
              const drawY = ty === 1 ? 0 : 256;
              ctx.drawImage(img, tx * 256, drawY, 256, 256);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = `/cesium/Assets/Textures/NaturalEarthII/1/${tx}/${ty}.jpg`;
          })
        );
      }
    }
    Promise.all(loads).then(() => {
      if (active) {
        earthImgRef.current = offscreen;
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (viewMode === "encounter" && selectedAlert) {
      // 2D Encounter B-Plane / Local Relative Frame
      ctx.fillStyle = "#070d19";
      ctx.fillRect(0, 0, w, h);

      const primPts = scenario.trajectories[scenario.primary_object_id];
      const secPts = scenario.trajectories[selectedAlert.secondary_id];
      const pKm = primPts ? interpolateVec3(primPts, clockOffsetS, "eci_km") : [0, 0, 0];
      const sKm = secPts ? interpolateVec3(secPts, clockOffsetS, "eci_km") : [1, 0, 0];

      const dx = sKm[0] - pKm[0];
      const dy = sKm[1] - pKm[1];
      const dz = sKm[2] - pKm[2];
      const distKm = Math.hypot(dx, dy, dz);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const spanKm = Math.max(3, Math.min(30, selectedAlert.min_separation_km * 4 + 4));
      const pxPerKm = Math.min(w, h) * 0.35 / spanKm;

      // Grid rings
      ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
      ctx.lineWidth = 1;
      for (const ringKm of [1, 2, 5, 10]) {
        if (ringKm * pxPerKm < Math.min(w, h) * 0.45) {
          ctx.beginPath();
          ctx.arc(cx, cy, ringKm * pxPerKm, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "rgba(148, 163, 184, 0.7)";
          ctx.font = "11px monospace";
          ctx.fillText(`${ringKm} km`, cx + ringKm * pxPerKm + 4, cy - 4);
        }
      }

      // Project relative offset into local 2D axes centered on Primary
      const sx = cx + Math.max(-w * 0.4, Math.min(w * 0.4, dx * pxPerKm));
      const sy = cy - Math.max(-h * 0.4, Math.min(h * 0.4, (dy + dz * 0.5) * pxPerKm));

      // Uncertainty ellipse (3-sigma R/T)
      const sig = selectedAlert.uncertainty?.sigma_rtn_km;
      if (sig) {
        const rx = Math.max(8, sig[1] * 3 * pxPerKm);
        const ry = Math.max(8, sig[0] * 3 * pxPerKm);
        ctx.fillStyle = "rgba(249, 115, 22, 0.18)";
        ctx.strokeStyle = "rgba(253, 186, 116, 0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(sx, sy, Math.min(rx, w * 0.45), Math.min(ry, h * 0.45), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Separation line
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Maneuver ghost marker if selected
      if (selectedOption && !selectedOption.is_baseline && selectedOption.post_trajectory_points.length > 0) {
        const mKm = interpolateVec3(selectedOption.post_trajectory_points, clockOffsetS, "eci_km");
        const mx = cx + Math.max(-w * 0.4, Math.min(w * 0.4, (mKm[0] - pKm[0]) * pxPerKm));
        const my = cy - Math.max(-h * 0.4, Math.min(h * 0.4, ((mKm[1] - pKm[1]) + (mKm[2] - pKm[2]) * 0.5) * pxPerKm));
        ctx.fillStyle = selectedOption.status === "REJECTED" ? "#f43f5e" : "#10b981";
        ctx.beginPath();
        ctx.arc(mx, my, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#d1fae5";
        ctx.font = "600 12px sans-serif";
        ctx.fillText("Simulated Burn Position", mx + 12, my + 4);
      }

      // Primary satellite at center
      ctx.fillStyle = "#22d3ee";
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#cffafe";
      ctx.font = "600 12px sans-serif";
      ctx.fillText(scenario.primary_object_id, cx + 12, cy - 8);

      // Secondary debris diamond
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.moveTo(sx, sy - 9);
      ctx.lineTo(sx + 9, sy);
      ctx.lineTo(sx, sy + 9);
      ctx.lineTo(sx - 9, sy);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#fed7aa";
      ctx.fillText(`${selectedAlert.secondary_id} (${distKm.toFixed(3)} km)`, sx + 12, sy + 4);
      return;
    }

    // 2D Equirectangular Globe Map with bundled Natural Earth II + solar night mask
    ctx.fillStyle = "#081426";
    ctx.fillRect(0, 0, w, h);
    if (earthImgRef.current) {
      ctx.drawImage(earthImgRef.current, 0, 0, w, h);
    }

    // Day/night terminator shading driven by current UTC simulation clock
    const utcMs = Date.parse(scenario.window_start_utc) + clockOffsetS * 1000;
    const sun = solarSubpointDeg(utcMs);
    const sunLatRad = (sun.latDeg * Math.PI) / 180;
    const sunLonRad = (sun.lonDeg * Math.PI) / 180;
    ctx.fillStyle = "rgba(4, 9, 20, 0.48)";
    for (let gx = 0; gx < w; gx += 12) {
      for (let gy = 0; gy < h; gy += 12) {
        const lon = ((gx / w) * 360 - 180) * (Math.PI / 180);
        const lat = (90 - (gy / h) * 180) * (Math.PI / 180);
        const cosZ =
          Math.sin(lat) * Math.sin(sunLatRad) +
          Math.cos(lat) * Math.cos(sunLatRad) * Math.cos(lon - sunLonRad);
        if (cosZ < 0) {
          ctx.fillRect(gx, gy, 12, 12);
        }
      }
    }

    // Graticule lines
    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 1;
    for (let lon = -120; lon <= 120; lon += 60) {
      const x = ((lon + 180) / 360) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = ((90 - lat) / 180) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const toXY = (ecefKm: [number, number, number]) => {
      const { latDeg, lonDeg } = ecefToLatLonAltKm(ecefKm);
      return [((lonDeg + 180) / 360) * w, ((90 - latDeg) / 180) * h] as const;
    };

    // Draw primary & target ground tracks
    for (const obj of scenario.objects) {
      const pts = scenario.trajectories[obj.object_id];
      if (!pts || pts.length === 0) continue;
      const isPrimary = obj.object_id === scenario.primary_object_id;
      const isTarget = selectedAlert?.secondary_id === obj.object_id;
      if (isPrimary || isTarget) {
        ctx.strokeStyle = isPrimary ? "rgba(34, 211, 238, 0.85)" : "rgba(249, 115, 22, 0.85)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        let prevX = -999;
        for (let i = 0; i < Math.min(pts.length, 95); i++) {
          const [x, y] = toXY(pts[i].ecef_km);
          if (i === 0 || Math.abs(x - prevX) > w * 0.45) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
          prevX = x;
        }
        ctx.stroke();
      }

      const curr = interpolateVec3(pts, clockOffsetS, "ecef_km");
      const [mx, my] = toXY(curr);
      ctx.fillStyle = isPrimary
        ? "#22d3ee"
        : isTarget
          ? "#f97316"
          : obj.object_type === "DEBRIS"
            ? "#fb923c"
            : "#60a5fa";
      if (obj.object_type === "DEBRIS") {
        ctx.beginPath();
        ctx.moveTo(mx, my - 6);
        ctx.lineTo(mx + 6, my);
        ctx.lineTo(mx, my + 6);
        ctx.lineTo(mx - 6, my);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(mx, my, isPrimary ? 6.5 : 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (isPrimary || isTarget) {
        ctx.fillStyle = "#f8fafc";
        ctx.font = "600 11px sans-serif";
        ctx.fillText(obj.object_id, mx + 8, my - 6);
      }
    }
  }, [clockOffsetS, scenario, selectedAlert, selectedOption, viewMode]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (viewMode === "encounter") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    let bestId: string | null = null;
    let bestD = 22;
    for (const obj of scenario.objects) {
      const pts = scenario.trajectories[obj.object_id];
      if (!pts) continue;
      const curr = interpolateVec3(pts, clockOffsetS, "ecef_km");
      const { latDeg, lonDeg } = ecefToLatLonAltKm(curr);
      const mx = ((lonDeg + 180) / 360) * canvas.width;
      const my = ((90 - latDeg) / 180) * canvas.height;
      const d = Math.hypot(mx - cx, my - cy);
      if (d < bestD) {
        bestD = d;
        bestId = obj.object_id;
      }
    }
    if (bestId) onSelectSecondary(bestId);
  };

  return (
    <div className="viewport-canvas-wrap fallback-2d-wrap" aria-label="2D Orbital Simulation Fallback">
      <canvas
        ref={canvasRef}
        width={960}
        height={480}
        className="fallback-2d-canvas"
        onClick={handleClick}
      />
      <div className="viewport-hud-top">
        <span className="hud-pill">
          2D Fallback Mode · {viewMode === "globe" ? "Ground Track & Terminator" : "Relative Encounter Plane"}
        </span>
        <span className="hud-pill hud-muted">Click markers to inspect alerts</span>
      </div>
    </div>
  );
}
