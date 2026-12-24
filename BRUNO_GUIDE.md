# DebrisWatch with BRUNO

**24 December 2026 · Educational orbital monitoring and simulation**

The bottom-right cyan orb opens the mission assistant. The same control is available under **••• → AI Assistant · BRUNO**. You can drag the assistant header on a desktop, minimise it to see more of Earth, or close it. Mouse and touch controls do not require microphone or camera access.

## Start on Windows

1. Extract the entire ZIP into a **new folder** and open the inner DebrisWatch folder in Antigravity. Keep your previous project separate. Close any previous development servers on ports 4173 and 8000.
2. Install Python 3.12 and Node.js 24 with npm if needed. Double-click **Start_BRUNO.cmd** or run it in the Antigravity terminal. The first run needs internet access for package installation. It creates a local virtual environment, installs dependencies, builds the frontend and opens the browser. No AI key is required for the local controls.
3. Keep both server windows open. Visit http://127.0.0.1:4173/ in a WebGL-capable browser. Close both server windows to stop the app. After editing frontend source, rebuild with npm run build in the frontend folder. If an earlier copy remains visible, close its tabs and reload the updated page.

### Manual setup from the project root in PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
Set-Location frontend
npm.cmd ci
npm.cmd run build
Set-Location ..
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

In a second terminal from the project root, run the following commands.

```powershell
Set-Location frontend
npm.cmd run preview
```

## First demonstration

| Control | How to use it |
|---|---|
| Text | Enter “Track the ISS”, then “Show its trajectory”. Try “Compare ISS and Hubble” with the backend running. |
| Voice | Press once to speak and send a single request. The speaker button controls reply playback. |
| Hey Bruno | Opt in to listening while the assistant is open or minimised. Say “Hey Bruno, show whole Earth”. You can also say “Hey Bruno” and give the request within seven seconds. Repeat the wake phrase for each new request. |
| Hand control | Grant camera access, then minimise chat to uncover the globe. Pinch thumb and index finger on one hand and drag to rotate. Pinch both hands and move them apart or together to zoom. Release the pinch, point with only one index finger and hold the cursor on a visible satellite for about a second to pin it. |
| Spoken alerts | Opt in to a spoken cue for the top dashboard incident. Repeated identical notices are suppressed for this session. View the dashboard for evidence, source and severity. |
| Simulation | “Run demo eight” opens a simulated battery exercise. “Run an avoidance simulation” requests fictional Demo 9. Keep the backend running for the full investigation. |
| Reports | “Export PDF report” requests a local English-friendly chat summary. The existing PDF engine uses limited character support and short excerpts. Keep original chat text for Telugu and Hindi. |

**Language selector.** English, Telugu and Hindi are available. Short examples include “భూమి చూపించు”, “కక్ష్య చూపించు”, “पूरी पृथ्वी दिखाओ” and “अलर्ट दिखाओ”. Some longer tool responses remain in English. Available speech recognition and voices depend on the browser, network and device.

**Orb colours.** Cyan means ready, green listening, violet analysing, white speaking, yellow simulation, orange warning and red critical review. An urgent incident can take precedence over other colours.

## Permissions and data

- Hand tracking uses a local MediaPipe model and local WebAssembly assets. The gesture module processes frames in the browser, with no camera recording or frame upload by this module. Use HTTPS or localhost. Press Stop camera or Escape to stop it.
- Voice recognition relies on browser speech services. Those services can process audio online, including while waiting for the wake phrase. Use text if this is unsuitable. Stop wake mic, close BRUNO or hide the tab to end listening. Hiding the tab or closing the assistant also stops camera capture. Minimising keeps enabled controls active. Spoken alerts are a separate session toggle and can continue while chat is closed.
- Short commands run in the frontend. Other submitted prompts go to the existing backend and may use an external provider if configured. The offline interface supports a smaller command set.
- BRUNO controls the app. It cannot operate your computer, send commands to a spacecraft, authorise manoeuvres or establish a live operator connection.

## Changes and verification

BRUNO uses a lightweight Three.js wireframe projected on a small canvas. It keeps the existing Cesium globe, catalogue, glass chat and demos. The hand tracker adapts the original ULTRON UI and adds finger dwell selection, local assets and cleanup. The local assistant distinguishes a current risk query from an explicitly selected fictional exercise. Battery-only recovery figures are restricted to the local exercise.

The screening engines group overlapping minima while the pair stays within the threshold. Separate sampled out-of-band gaps begin new passes. This is a sampled method and can miss short transitions. The following controlled regressions passed on both engines.

| Reproduction | Earlier records | BRUNO records |
|---|---:|---:|
| Synthetic 1.666 km pass, 15 min, 5 km threshold | 1 | 1 |
| Three separated passes, 120 min, 20 km threshold | 10 | 3 |
| One continuous pass, 15 min, 5 km threshold | 59 | 1 |

For the active 15,774-object snapshot with a 15-minute window and 5 km threshold starting at 2026-12-11 05:01:48.446 UTC, the compiled worker and Python returned 375 review candidates each. Counts depend on catalogue, start time and threshold. This result is historical and does not establish operational accuracy or equal event times.

Run Python tests from the project root with the environment Python and `-m pytest -q backend/tests`. Run `npm test` and `npm run build` in frontend. The review used Linux, Python 3.12, Node 24 and headless Chromium. Camera startup, model loading and shutdown used a simulated video stream. Gesture mapping used synthetic hand landmarks. Wake words and speech used simulated browser speech events. No physical camera, microphone, Windows launcher, real operator connection or Android device was verified. Real satellite positions remain predictions. Other audit limitations, including covariance import validation and scenario-only avoidance checks, still apply.

## Credits

The tracker adapts [Sagar Tamang’s ULTRON Orb UI](https://github.com/SAGAR-TAMANG/ultron-by-sagar-builds) handTracker.ts, Git blob 73e44063c54b35a75a82a29c218429e65e73bed5. See docs/ULTRON-LICENSE.txt. The BRUNO orb is an original Three.js implementation. See docs/THREE-LICENSE.txt. MediaPipe Tasks Vision 0.10.35 is installed through npm. Its [hand landmarker model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) is bundled in frontend/public/bruno. Model SHA-256 is fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1. See docs/Apache-2.0.txt and docs/ATTRIBUTION.md.

![The BRUNO control panel beside the DebrisWatch globe](docs/BRUNO_Preview.png)
