import { useEffect, useRef } from "react";
import {
  Euler,
  IcosahedronGeometry,
  Quaternion,
  Vector3,
  WireframeGeometry,
} from "three";

export const tones = {
  Ready: "#45edff",
  Listening: "#5bf5a1",
  Analysing: "#bb95ff",
  Simulation: "#ffdc62",
  Warning: "#ffa651",
  Critical: "#ff5568",
  Speaking: "#ffffff",
};
export type OrbPhase = keyof typeof tones;

// A rotating Three.js wireframe is projected onto a tiny canvas so the globe
// retains the only persistent WebGL context. All dimensions are in orb units.
export function BrunoOrb({ phase }: { phase: OrbPhase }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const c = ctx;
    const shape = new IcosahedronGeometry(31, 2);
    const wire = new WireframeGeometry(shape);
    const vertices = wire.getAttribute("position");
    const points = Array.from({ length: vertices.count }, (_, i) =>
      new Vector3().fromBufferAttribute(vertices, i),
    );
    wire.dispose();
    shape.dispose();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const color = tones[phase];
    const q = new Quaternion(),
      a = new Vector3(),
      b = new Vector3();
    let id = 0,
      last = -100;
    const tau = Math.PI * 2;
    function draw(ms: number) {
      if (!reduced.matches && !document.hidden)
        id = requestAnimationFrame(draw);
      if (ms - last < 1000 / 24) return;
      last = ms;
      const t = reduced.matches ? 0 : ms / 1000;
      const pulse =
        phase === "Speaking"
          ? Math.sin(14 * t) * 0.09
          : phase === "Listening"
            ? 0.07 * Math.sin(t * 6)
            : 0.023 * Math.sin(2 * t);
      c.setTransform(2, 0, 0, 2, 100, 100);
      c.clearRect(-50, -50, 100, 100);
      const fog = c.createRadialGradient(0, 0, 1, 0, 0, 46);
      fog.addColorStop(0, "#fff");
      fog.addColorStop(0.12, color);
      fog.addColorStop(0.34, color + "65");
      fog.addColorStop(0.54, "#051c3a");
      fog.addColorStop(0.68, color + "77");
      fog.addColorStop(1, color + "00");
      c.fillStyle = fog;
      c.fillRect(-49, -49, 98, 98);
      q.setFromEuler(
        new Euler(
          0.28 * Math.sin(t * 0.6),
          t * (phase === "Analysing" ? 1.4 : 0.31),
          -0.45,
        ),
      );
      c.save();
      c.scale(1 + pulse, 1 + pulse);
      c.globalCompositeOperation = "lighter";
      for (const near of [false, true]) {
        c.beginPath();
        for (let i = 0; i < points.length; i += 2) {
          a.copy(points[i]).applyQuaternion(q);
          b.copy(points[i + 1]).applyQuaternion(q);
          if (a.z + b.z > 0 !== near) continue;
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
        }
        c.lineWidth = near ? 0.7 : 0.45;
        c.strokeStyle = color + (near ? "aa" : "60");
        c.stroke();
      }
      c.lineWidth = 1.1;
      for (let i = 0; i < 3; i++) {
        c.strokeStyle = i === 1 ? "#ffffffbf" : color;
        c.beginPath();
        c.ellipse(0, 0, 36 - i * 3, 10 + i * 3, t * 0.22 + i * 1.05, 0, tau);
        c.stroke();
      }
      c.restore();
      for (let i = 0; i < 64; i++) {
        const angle = (tau * i) / 64 + t * 0.16;
        c.beginPath();
        c.arc(0, 0, 42, angle, angle + 0.048);
        c.strokeStyle = i % 4 === 0 ? "#e1faff" : color + "9c";
        c.lineWidth = i % 4 === 0 ? 3 : 1;
        c.stroke();
      }
      for (const offset of [0, Math.PI]) {
        const u = t * 0.76 + offset;
        c.beginPath();
        c.arc(0, 0, 46, u, u + 0.88);
        c.lineWidth = 1.5;
        c.strokeStyle = color;
        c.stroke();
        c.beginPath();
        c.arc(Math.cos(u + 0.88) * 46, Math.sin(u + 0.88) * 46, 2.4, 0, tau);
        c.fillStyle = "#fff";
        c.fill();
      }
    }
    function resume() {
      cancelAnimationFrame(id);
      last = -100;
      draw(performance.now());
    }
    resume();
    document.addEventListener("visibilitychange", resume);
    reduced.addEventListener("change", resume);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", resume);
      reduced.removeEventListener("change", resume);
    };
  }, [phase]);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      className="bruno-orb"
      width={200}
      height={200}
    />
  );
}
