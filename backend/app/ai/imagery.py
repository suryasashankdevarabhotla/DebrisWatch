"""Satellite imagery intelligence: public STAC metadata lookup (Sentinel-2/Landsat) & local image analysis."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, wait
import base64
from datetime import datetime, timedelta, timezone
import struct
from typing import Any
import zlib

import httpx
import numpy as np

from .config import get_secret_api_key, load_ai_config
from .schemas import (
    AIImageAnalysisRequest,
    AIImageAnalysisResponse,
    AIImageryScene,
    AIImagerySearchRequest,
    AIImagerySearchResponse,
)

# Standard honest note applied to every imagery response
_DEFAULT_LIMITATIONS = [
    "Earth observation imagery (10m-30m optical/radar) CANNOT resolve individual small debris fragments.",
    "Earth observation imagery CANNOT diagnose internal spacecraft subsystem health or battery faults.",
    "Historical archive scenes are strictly dated and are never relabeled as current/live imagery.",
]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


# One bounded pool across requests. Wait for partial results only until the deadline.
_SCENE_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="bruno-scenes")
SCENE_WAIT_SECONDS = 2.1


def search_satellite_imagery(req: AIImagerySearchRequest) -> AIImagerySearchResponse:
    """Query free public Element84 Earth Search STAC (Sentinel-2 L2A) for real scene metadata & dates."""
    cfg = load_ai_config()
    now_dt = datetime.now(timezone.utc)
    end_dt = now_dt
    start_recent = now_dt - timedelta(days=45)
    start_hist = now_dt - timedelta(days=max(90, req.months_back * 30 + 30))
    end_hist = now_dt - timedelta(days=max(30, req.months_back * 30 - 30))

    delta = 0.25  # ~25 km half-box around queried coordinate
    bbox = [
        round(max(-180.0, req.lon_deg - delta), 4),
        round(max(-90.0, req.lat_deg - delta), 4),
        round(min(180.0, req.lon_deg + delta), 4),
        round(min(90.0, req.lat_deg + delta), 4),
    ]

    scenes: list[AIImageryScene] = []

    def _query_stac(
        collection: str,
        sensor_label: str,
        imagery_kind: str,
        res_m: float,
        dt_from: datetime,
        dt_to: datetime,
        tag: str,
        is_hist: bool,
        cloud_filter: bool = True,
    ) -> AIImageryScene | None:
        payload: dict[str, Any] = {
            "collections": [collection],
            "bbox": bbox,
            "datetime": f"{dt_from.strftime('%Y-%m-%dT%H:%M:%SZ')}/{dt_to.strftime('%Y-%m-%dT%H:%M:%SZ')}",
            "limit": 3,
        }
        if cloud_filter:
            payload["query"] = {"eo:cloud_cover": {"lte": req.max_cloud_pct}}
        try:
            with httpx.Client(timeout=1.7) as client:
                res = client.post(cfg.stac_api_url, json=payload)
                if res.status_code != 200:
                    return None
                features = res.json().get("features") or []
                if not features:
                    return None
                feat = features[0]
                props = feat.get("properties") or {}
                assets = feat.get("assets") or {}
                thumb = (
                    (assets.get("thumbnail") or {}).get("href")
                    or (assets.get("rendered_preview") or {}).get("href")
                )
                return AIImageryScene(
                    scene_id=str(feat.get("id") or f"{collection}-{tag}"),
                    label=f"{req.location_name} — {tag} ({sensor_label})",
                    sensor=sensor_label,
                    imagery_kind=imagery_kind,  # type: ignore[arg-type]
                    acquisition_date_utc=str(props.get("datetime") or ""),
                    spatial_resolution_m=res_m,
                    cloud_cover_pct=round(float(props.get("eo:cloud_cover")), 1)
                    if props.get("eo:cloud_cover") is not None
                    else None,
                    source=f"{sensor_label} via Element84 Earth Search STAC (free public)",
                    source_url=cfg.stac_api_url,
                    preview_url=thumb,
                    bbox=list(feat.get("bbox") or bbox),
                    is_live_fetched=True,
                    is_historical=is_hist,
                    limitations=f"{res_m:.0f}m {'SAR radar (cloud-penetrating, speckle noise)' if imagery_kind == 'radar' else 'optical imagery (clouds obscure ground features)'}.",
                )
        except Exception:
            return None

    requests = [
        _SCENE_POOL.submit(_query_stac, "sentinel-2-l2a", "Sentinel-2 MSI (Optical L2A)", "optical", 10.0, start_recent, end_dt, "Latest Available", is_hist=False),
        _SCENE_POOL.submit(_query_stac, "sentinel-2-l2a", "Sentinel-2 MSI (Optical L2A)", "optical", 10.0, start_hist, end_hist, f"~{req.months_back} Months Prior", is_hist=True),
        _SCENE_POOL.submit(_query_stac, "sentinel-1-grd", "Sentinel-1 SAR (GRD Radar)", "radar", 10.0, start_recent, end_dt, "Latest Radar", is_hist=False, cloud_filter=False),
        _SCENE_POOL.submit(_query_stac, "landsat-c2-l2", "Landsat 8/9 OLI (Collection 2 L2)", "optical", 30.0, start_recent, end_dt, "Latest Landsat", is_hist=False),
    ]
    ready, pending = wait(requests, timeout=SCENE_WAIT_SECONDS)
    for task in pending:
        task.cancel()
    for task in requests:
        if task in ready and (scene := task.result()) is not None:
            scenes.append(scene)
    live_ok = bool(scenes)

    # Always include transparent bundled local reference layer descriptor so users know what IS offline-available
    scenes.append(
        AIImageryScene(
            scene_id=f"local-natural-earth-{round(req.lat_deg, 2)}-{round(req.lon_deg, 2)}",
            label=f"{req.location_name} — Bundled Base Map (Natural Earth II / OSM)",
            sensor="Natural Earth II Shaded Relief (Local) + Optional OSM Tiles",
            imagery_kind="map_overlay",
            acquisition_date_utc="2024-01-01T00:00:00Z",
            spatial_resolution_m=None,
            cloud_cover_pct=None,
            source="Locally bundled Natural Earth II (public domain) + Atlas 2023 India LGD boundaries",
            source_url="https://www.naturalearthdata.com/",
            preview_url="/earth.jpg",
            bbox=bbox,
            is_live_fetched=False,
            is_historical=True,
            limitations="Cartographic base map / reference layer — NOT a recent satellite acquisition.",
        )
    )

    overlap_note = None
    if req.include_debris_overlay:
        overlap_note = (
            "Simulated Kakinada coastal exercise footprint (SIM-SAT-4, fictional) can be overlaid "
            "directly on the 3D globe via Flight & re-entry → Ground or 'Show simulated footprint'. "
            "No real debris recovery point is asserted."
        )
        scenes.append(
            AIImageryScene(
                scene_id="sim-footprint-overlay",
                label=f"{req.location_name} — Simulated Debris Footprint Overlay (Fictional)",
                sensor="DebrisWatch RK4 Monte Carlo Contour Layer",
                imagery_kind="simulated_overlay",
                acquisition_date_utc=_utc_now(),
                spatial_resolution_m=None,
                cloud_cover_pct=None,
                source="DebrisWatch Educational Simulation (SIM-SAT-4)",
                bbox=bbox,
                is_live_fetched=False,
                is_historical=False,
                limitations="Strictly fictional practice contour — NOT an observed debris scar or impact photo.",
            )
        )

    status = "live_stac_found" if live_ok else "public_reference_only"
    msg = (
        f"Retrieved {sum(1 for s in scenes if s.is_live_fetched)} satellite scene(s) from Earth Search alongside local reference layers."
        if live_ok
        else (
            "No matching satellite scene was available in time. "
            "Showing honestly labeled local Natural Earth II reference metadata (zero live satellite imagery fabricated)."
        )
    )

    if pending:
        msg += " Some searches timed out. Coverage may be incomplete."
    return AIImagerySearchResponse(
        location_name=req.location_name,
        lat_deg=req.lat_deg,
        lon_deg=req.lon_deg,
        status=status,
        status_message=msg,
        scenes=scenes,
        comparison_available=len(scenes) >= 2,
        debris_footprint_overlap_note=overlap_note,
        limitations=list(_DEFAULT_LIMITATIONS),
        timestamp_utc=_utc_now(),
    )


def _inspect_png(raw: bytes) -> tuple[int | None, int | None, dict[str, Any]]:
    """Parse PNG dimensions and sample RGB channel ratios using pure Python stdlib + NumPy."""
    if len(raw) < 24 or raw[:8] != b"\x89PNG\r\n\x1a\n":
        return None, None, {}
    w, h, bit_depth, color_type = struct.unpack(">IIBB", raw[16:26])
    # Collect IDAT chunks to compute honest RGB ratios for 8-bit RGB/RGBA PNGs
    idat = bytearray()
    pos = 8
    while pos + 8 <= len(raw):
        ln = struct.unpack(">I", raw[pos : pos + 4])[0]
        ctype = raw[pos + 4 : pos + 8]
        chunk_data = raw[pos + 8 : pos + 8 + ln]
        if ctype == b"IDAT":
            idat.extend(chunk_data)
        elif ctype == b"IEND":
            break
        pos += 12 + ln

    stats: dict[str, Any] = {"bit_depth": bit_depth, "color_type": color_type}
    if bit_depth == 8 and color_type in (2, 6) and w <= 2048 and h <= 2048 and idat:
        try:
            decomp = zlib.decompress(bytes(idat))
            bpp = 3 if color_type == 2 else 4
            stride = 1 + w * bpp
            rows_available = min(h, len(decomp) // stride)
            if rows_available >= 1:
                arr = np.frombuffer(decomp[: rows_available * stride], dtype=np.uint8).reshape(rows_available, stride)
                # Sample up to 24,000 unfiltered/near-zero-filter pixels cleanly
                keep = arr[arr[:, 0] == 0]
                if len(keep) == 0:
                    keep = arr[: min(64, rows_available)]
                rgb = keep[:, 1 : 1 + w * bpp].reshape(-1, bpp)[:, :3].astype(np.float32)
                if len(rgb) > 0:
                    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
                    brightness = float(np.mean(0.299 * r + 0.587 * g + 0.114 * b))
                    blue_dom = float(np.mean((b > r + 14) & (b > g + 4))) * 100.0
                    green_dom = float(np.mean((g > r + 8) & (g > b + 6))) * 100.0
                    bright_cloud = float(np.mean((r > 210) & (g > 210) & (b > 210))) * 100.0
                    neutral = float(np.mean((np.abs(r - g) < 16) & (np.abs(g - b) < 16) & (brightness > 65))) * 100.0
                    stats.update({
                        "mean_brightness_0_255": round(brightness, 1),
                        "water_like_blue_pct": round(blue_dom, 1),
                        "vegetation_like_green_pct": round(green_dom, 1),
                        "bright_cloud_or_glint_pct": round(bright_cloud, 1),
                        "neutral_built_or_bare_pct": round(neutral, 1),
                    })
        except Exception:
            pass
    return w, h, stats


def _inspect_jpeg_dims(raw: bytes) -> tuple[int | None, int | None]:
    """Read SOF marker dimensions from JPEG bytes without Pillow."""
    i = 2
    n = len(raw)
    while i + 9 < n and raw[i] == 0xFF:
        marker = raw[i + 1]
        if marker in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", raw[i + 5 : i + 9])
            return w, h
        if marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7):
            i += 2
            continue
        seg_len = struct.unpack(">H", raw[i + 2 : i + 4])[0]
        if seg_len < 2:
            break
        i += 2 + seg_len
    return None, None


def analyse_uploaded_image(req: AIImageAnalysisRequest, *, allow_external: bool = True) -> AIImageAnalysisResponse:
    """Safely validate and analyse an uploaded satellite image (local pixel statistics + optional Vision LLM)."""
    allowed = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}
    if req.mime_type.lower() not in allowed:
        return AIImageAnalysisResponse(
            valid=False,
            filename=req.filename,
            mime_type=req.mime_type,
            analysis_method="validation",
            summary="Unsupported image MIME type.",
            error=f"Allowed types: PNG, JPEG, WebP, GIF. Got {req.mime_type}.",
            timestamp_utc=_utc_now(),
        )

    b64 = req.data_base64
    if "," in b64 and b64.lstrip().startswith("data:"):
        b64 = b64.split(",", 1)[1]
    try:
        raw = base64.b64decode(b64, validate=True)
    except Exception:
        return AIImageAnalysisResponse(
            valid=False,
            filename=req.filename,
            mime_type=req.mime_type,
            analysis_method="validation",
            summary="Invalid base64 image encoding.",
            error="Could not decode uploaded image bytes.",
            timestamp_utc=_utc_now(),
        )

    if len(raw) > 6_000_000:
        return AIImageAnalysisResponse(
            valid=False,
            filename=req.filename,
            mime_type=req.mime_type,
            size_bytes=len(raw),
            analysis_method="validation",
            summary="Uploaded image exceeds 6 MB safety limit.",
            error="Please upload a smaller image (<= 6 MB).",
            timestamp_utc=_utc_now(),
        )

    w: int | None = None
    h: int | None = None
    indicators: dict[str, Any] = {}
    if req.mime_type.lower() == "image/png":
        w, h, indicators = _inspect_png(raw)
    elif req.mime_type.lower() in ("image/jpeg", "image/jpg"):
        w, h = _inspect_jpeg_dims(raw)
        indicators = {"format_note": "JPEG dimensions inspected locally; attach Vision API key for semantic land-cover interpretation."}

    # Optional external vision model ONLY when user configured AI_API_KEY + VISION_MODEL
    cfg = load_ai_config()
    api_key = get_secret_api_key()
    method = "Local Header & RGB Spectral-Ratio Heuristic (No external paid API)"
    if allow_external and cfg.vision_model and api_key and cfg.provider in ("openai", "custom"):
        try:
            url = (cfg.base_url.rstrip("/") if cfg.base_url else "https://api.openai.com/v1") + "/chat/completions"
            with httpx.Client(timeout=2.0) as client:
                r = client.post(
                    url,
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": cfg.vision_model,
                        "messages": [
                            {
                                "role": "system",
                                "content": (
                                    "You are DebrisWatch AI Vision. Describe ONLY clearly visible features in this satellite/map image. "
                                    "Never claim to identify tiny orbital debris fragments or internal spacecraft failures. "
                                    "State resolution and cloud limitations clearly."
                                ),
                            },
                            {
                                "role": "user",
                                "content": [
                                    {"type": "text", "text": req.question or "Describe visible features."},
                                    {"type": "image_url", "image_url": {"url": f"data:{req.mime_type};base64,{b64}"}},
                                ],
                            },
                        ],
                        "max_tokens": 350,
                    },
                )
                if r.status_code == 200:
                    text = r.json()["choices"][0]["message"]["content"]
                    return AIImageAnalysisResponse(
                        valid=True,
                        filename=req.filename,
                        mime_type=req.mime_type,
                        width_px=w,
                        height_px=h,
                        size_bytes=len(raw),
                        analysis_method=f"External Vision Model ({cfg.vision_model}) + Local Check",
                        summary=str(text),
                        visible_indicators=indicators,
                        limitations=list(_DEFAULT_LIMITATIONS),
                        timestamp_utc=_utc_now(),
                    )
        except Exception:
            method = "Local Fallback (Configured external vision model unreachable)"

    # Honest local summary from real decoded byte stats
    if "water_like_blue_pct" in indicators:
        summary = (
            f"Inspected '{req.filename}' ({w}×{h} px, {len(raw)/1024:.1f} KB) locally. "
            f"Spectral RGB ratios estimate ~{indicators['water_like_blue_pct']}% blue/water-like, "
            f"~{indicators['vegetation_like_green_pct']}% green/vegetation-like, "
            f"~{indicators['neutral_built_or_bare_pct']}% neutral built-up/bare-ground-like, and "
            f"~{indicators['bright_cloud_or_glint_pct']}% bright cloud/glint pixels (mean brightness {indicators['mean_brightness_0_255']}/255). "
            "No georeferencing metadata or acquisition timestamp was supplied, so geographic coordinates and land-area km² cannot be certified."
        )
    else:
        dim_str = f"{w}×{h} px" if w and h else "unknown pixel dimensions"
        summary = (
            f"Validated '{req.filename}' ({dim_str}, {len(raw)/1024:.1f} KB, {req.mime_type}). "
            "Local inspection verified the file safely without calling a paid vision API. "
            "Configure AI_PROVIDER=openai, VISION_MODEL, and AI_API_KEY in .env to enable semantic multimodal interpretation."
        )

    return AIImageAnalysisResponse(
        valid=True,
        filename=req.filename,
        mime_type=req.mime_type,
        width_px=w,
        height_px=h,
        size_bytes=len(raw),
        analysis_method=method,
        summary=summary,
        visible_indicators=indicators,
        limitations=list(_DEFAULT_LIMITATIONS) + [
            "Untrusted uploaded imagery has no verified acquisition date or georeference unless embedded externally.",
            "RGB color heuristics are NOT calibrated multispectral land-use classification.",
        ],
        timestamp_utc=_utc_now(),
    )
