# DebrisWatch AI — Agent, Imagery & Voice Guide

**"Your Intelligent Space Situational Awareness Agent"**

## 1. Connectivity & Anti-Hallucination Modes
DebrisWatch AI never fabricates numerical calculations, live satellite imagery, collision probabilities, damage costs, or internal spacecraft failures. Every badge in the chat window reports the exact active mode:
- **`AI Connected (<PROVIDER> · <MODEL>)`**: Optional external LLM synthesis grounded strictly on verified backend tool outputs (`AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` set in `.env`).
- **`Local Assistant Mode`**: Default zero-cost mode when no API key is configured. Deterministic intent planning calls the real FastAPI physics, SGP4, 6×6 CW STM, XAI, and re-entry engines directly.
- **`Offline Mode · Local Rules`**: Pure browser fallback when FastAPI or networking is disconnected — continues local catalogue search, globe navigation, Demo 2/3/7/8/9 replay launches, and PDF export honestly without fabricating LLM responses.

## 2. Three Interconnected Floating Windows
- **Window A — Satellite Information ([`MissionCard.tsx`](../frontend/src/components/MissionCard.tsx))**: Displays identity, mission class, altitude/velocity/inclination/period/apogee/perigee, yellow 30-min forecast, and buttons **`Ask AI`**, **`View alerts`**, **`Run simulation`**, **`Track satellite`**, and **`More parameters`**.
- **Window B — Alerts & Simulation ([`SatelliteAlertsWindow.tsx`](../frontend/src/components/SatelliteAlertsWindow.tsx))**: Auto-positions beside Window A with 8-tier severity badges (`Green / Blue / Yellow / Orange / Red / Purple / Grey`), parameter table, **15-point emergency Q&A**, and **`Investigate with AI`**, **`Run simulation`**, **`View encounter`**, **`View trajectory`**, **`Generate report`**, **`Acknowledge`**.
- **Window C — DebrisWatch AI ([`DebrisWatchAI.tsx`](../frontend/src/components/DebrisWatchAI.tsx))**: Opened via the breathing lower-right AI orb (never auto-opened on startup) or `••• → AI Assistant · DebrisWatch AI`. Includes draggable/resizable glass UI, minimise/maximise/restore/close, new chat/history/clear/copy/regenerate/stop, image/file upload, English/Telugu/Hindi Web Speech voice STT+TTS, selected-satellite context chip, 10 interactive welcome suggestions, rich cards/tables/bar charts/before-after imagery comparison slider, and PDF/CSV/JSON export.

## 3. Satellite Imagery Intelligence (`backend/app/ai/imagery.py`)
- Queries free documented **Element84 Earth Search STAC (`sentinel-2-l2a`)** metadata when online for real acquisition dates, cloud cover, and scene previews — honestly falls back to locally bundled Natural Earth II reference metadata when offline/unreachable.
- Validates and inspects user-uploaded PNG/JPEG/WebP/GIF images safely (`<= 6 MB`) with local PNG `struct`/`zlib`/NumPy RGB spectral-ratio heuristics (plus optional `VISION_MODEL` when configured).
- Always states limitations: 10m–30m optical/radar imagery cannot resolve small orbital debris fragments or diagnose internal spacecraft health, and archived maps are never relabeled as live acquisitions.

## 4. Provider Configuration (`.env`)
Copy [`.env.example`](../.env.example) to `.env` in the repository root and configure only if you want external LLM/vision synthesis:
- `AI_PROVIDER`: `openai` | `gemini` | `ollama` | `custom`
- `AI_MODEL`: e.g. `gpt-4o-mini`, `gemini-2.5-flash`, `llama3.2`
- `AI_API_KEY`: backend-only key (never sent to frontend)
- `AI_BASE_URL` / `LOCAL_MODEL_URL` / `VISION_MODEL`
- `DEBRISWATCH_ENABLE_AI=0` cleanly disables all `/api/v1/ai/*` routes.

## 5. DEMO 9 — AI-Powered Orbital Emergency Investigation
Launch via **`••• → Hackathon Demos → DEMO 9`** or click the lower-right AI orb and ask:
1. *"Which satellite is currently at the highest predicted collision risk?"*
2. *"Run a simulation and show me the best available avoidance option."*
3. *"What happens if tracking accuracy decreases?"*
4. *"Generate a report summarizing our investigation."*
