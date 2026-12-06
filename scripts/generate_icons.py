"""Generate crisp, zero-dependency SVG and PNG icons (regular + maskable) for DebrisWatch PWA."""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

ICONS_DIR = Path(__file__).resolve().parent.parent / "frontend" / "public" / "icons"

SVG_ICON = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="DebrisWatch orbital safety icon">
  <defs>
    <radialGradient id="earthGrad" cx="42%" cy="38%" r="62%">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="55%" stop-color="#0369a1"/>
      <stop offset="100%" stop-color="#0a1628"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="96" fill="#09101d"/>
  <circle cx="256" cy="256" r="142" fill="url(#earthGrad)" stroke="#7dd3fc" stroke-opacity="0.35" stroke-width="4"/>
  <ellipse cx="256" cy="256" rx="206" ry="76" transform="rotate(-24 256 256)" fill="none" stroke="#38bdf8" stroke-width="10" stroke-dasharray="14 10" stroke-linecap="round"/>
  <ellipse cx="256" cy="256" rx="194" ry="86" transform="rotate(32 256 256)" fill="none" stroke="#f59e0b" stroke-width="8" stroke-opacity="0.85"/>
  <circle cx="386" cy="174" r="16" fill="#22d3ee" stroke="#09101d" stroke-width="5"/>
  <polygon points="150,152 168,176 132,176" fill="#f97316" stroke="#09101d" stroke-width="4"/>
</svg>
"""


def _write_png(path: Path, size: int, maskable: bool = False) -> None:
    """Render an anti-aliased RGBA PNG icon cleanly using pure Python + zlib."""
    cx = cy = size * 0.5
    scale = (size / 512.0) * (0.76 if maskable else 1.0)
    earth_r = 142.0 * scale
    bg_r, bg_g, bg_b = 9, 16, 29

    ang1 = math.radians(24.0)
    c1, s1 = math.cos(ang1), math.sin(ang1)
    rx1, ry1 = 206.0 * scale, 76.0 * scale

    ang2 = math.radians(-32.0)
    c2, s2 = math.cos(ang2), math.sin(ang2)
    rx2, ry2 = 194.0 * scale, 86.0 * scale

    sat_x = cx + (130.0 * scale)
    sat_y = cy - (82.0 * scale)
    deb_x = cx - (106.0 * scale)
    deb_y = cy - (94.0 * scale)

    rows = bytearray()
    for y in range(size):
        rows.append(0)  # filter type 0
        for x in range(size):
            px = x + 0.5 - cx
            py = y + 0.5 - cy
            dist = math.hypot(px, py)
            r, g, b = bg_r, bg_g, bg_b

            # Earth sphere with simple directional sunlight
            if dist <= earth_r + 1.0:
                alpha = max(0.0, min(1.0, earth_r + 0.5 - dist))
                lx = (px + 0.25 * earth_r) / earth_r
                ly = (py + 0.25 * earth_r) / earth_r
                shade = max(0.15, min(1.0, 1.05 - 0.65 * math.hypot(lx, ly)))
                er = int(14 + 46 * shade)
                eg = int(58 + 135 * shade)
                eb = int(112 + 138 * shade)
                r = int(r * (1 - alpha) + er * alpha)
                g = int(g * (1 - alpha) + eg * alpha)
                b = int(b * (1 - alpha) + eb * alpha)

            # Orbit ring 1 (cyan)
            u1 = px * c1 - py * s1
            v1 = px * s1 + py * c1
            e1 = abs(math.hypot(u1 / rx1, v1 / ry1) - 1.0) * min(rx1, ry1)
            if e1 < 4.5 * scale:
                a1 = max(0.0, min(1.0, (4.5 * scale - e1) / 1.5)) * 0.9
                r = int(r * (1 - a1) + 56 * a1)
                g = int(g * (1 - a1) + 189 * a1)
                b = int(b * (1 - a1) + 248 * a1)

            # Orbit ring 2 (amber)
            u2 = px * c2 - py * s2
            v2 = px * s2 + py * c2
            e2 = abs(math.hypot(u2 / rx2, v2 / ry2) - 1.0) * min(rx2, ry2)
            if e2 < 4.0 * scale:
                a2 = max(0.0, min(1.0, (4.0 * scale - e2) / 1.5)) * 0.85
                r = int(r * (1 - a2) + 245 * a2)
                g = int(g * (1 - a2) + 158 * a2)
                b = int(b * (1 - a2) + 11 * a2)

            # Civilian satellite marker (cyan circle)
            d_sat = math.hypot((x + 0.5) - sat_x, (y + 0.5) - sat_y)
            if d_sat <= 16.0 * scale:
                r, g, b = 34, 211, 238

            # Debris marker (amber-orange diamond)
            d_deb = abs((x + 0.5) - deb_x) + abs((y + 0.5) - deb_y)
            if d_deb <= 18.0 * scale:
                r, g, b = 249, 115, 22

            rows.extend((r, g, b, 255))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(rows), level=6)
    png_bytes = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    path.write_bytes(png_bytes)


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    (ICONS_DIR / "icon.svg").write_text(SVG_ICON, encoding="utf-8")
    _write_png(ICONS_DIR / "icon-192.png", 192, maskable=False)
    _write_png(ICONS_DIR / "icon-512.png", 512, maskable=False)
    _write_png(ICONS_DIR / "icon-maskable-512.png", 512, maskable=True)
    print(f"Generated PWA icons in {ICONS_DIR}")


if __name__ == "__main__":
    main()
