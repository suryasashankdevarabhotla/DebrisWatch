import type { Aim } from "../engine/gestureSelection";

// Draw only the local cluster at 3x magnification. The preview has no hit area.
export function showAim(aim: Aim, ring: HTMLDivElement, lens: HTMLDivElement) {
  const {target, hits, progress} = aim;
  const center = target ?? aim.cursor;
  ring.hidden = false;
  ring.style.transform = `translate3d(${center.x}px,${center.y}px,0) translate(-50%,-50%)`;
  ring.style.background = `conic-gradient(#67edff ${progress*360}deg, #ffffff36 0)`;
  lens.hidden = !target;
  if (!target) return;
  const rightSpace = center.x + 294 < innerWidth;
  const stacked = !rightSpace && center.x < 294;
  const left = stacked ? center.x - 130 : rightSpace ? center.x + 26 : center.x - 286;
  const top = stacked ? (center.y + 160 < innerHeight ? center.y + 28 : center.y - 152) : center.y - 56;
  lens.style.transform = `translate3d(${Math.max(6, Math.min(innerWidth-266,left))}px,${Math.max(6,Math.min(innerHeight-132,top))}px,0)`;
  lens.querySelector("strong")!.textContent = target.name.replace(/ *\[[+P-]\]$/, "");
  lens.querySelector("span")!.textContent = "NORAD " + target.id;
  lens.querySelector("small")!.textContent = hits.length > 1 ?
    (hits.indexOf(target)+1) + " / " + hits.length + (aim.cycling ? " · Return to pin" : "  ·  Slide ↔ to cycle") : "Hold to pin";
  const canvas = lens.querySelector("canvas")!;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(2,0,0,2,80,80);
  ctx.clearRect(-40,-40,80,80);
  ctx.strokeStyle = "#75cfe633";
  ctx.beginPath();
  ctx.arc(0,0,29,0,Math.PI*2);
  ctx.moveTo(-40,0); ctx.lineTo(40,0);
  ctx.moveTo(0,-40); ctx.lineTo(0,40);
  ctx.stroke();
  for (const t of hits) {
    ctx.fillStyle = t.color;
    ctx.beginPath();
    ctx.arc((t.x-center.x)*3,(t.y-center.y)*3,2.5,0,2*Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = target.color;
  ctx.beginPath(); ctx.arc(0,0,4,0,Math.PI*2); ctx.fill();
  ctx.strokeStyle = "#dcfaff";
  ctx.beginPath(); ctx.arc(0,0,8,0,Math.PI*2); ctx.stroke();
  ctx.strokeStyle = "#68ffdf";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0,0,38,-Math.PI/2,(progress*2-.5)*Math.PI); ctx.stroke();
  ctx.lineWidth = 1;
}
