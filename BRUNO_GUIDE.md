# DebrisWatch with BRUNO

**24 December 2026 · Educational orbital monitoring and simulation**

The bottom-right cyan orb opens the mission assistant. The same control is available under **••• → AI Assistant · BRUNO**. You can drag the assistant header on a desktop, minimise it to see more of Earth, or close it. Mouse and touch controls do not require microphone or camera access.

## Fast replies · 25 December 2026

This build targets a useful response within four seconds of sending a typed question or receiving a final speech transcript. For a project already running in Antigravity, open ANTIGRAVITY_FAST_REPLIES.txt in this folder and paste the instructions into your agent. For a new installation follow the steps below.

- Greetings, catalogue counts and common questions about a selected satellite can be answered in the browser. Try “What is its altitude?” after pinning a satellite.
- For a comparison, try “Compare ISS and Hubble”. The backend returns calculated catalogue answers directly when no additional explanation is needed.
- The fixed fictional encounter uses the same versioned, validated saved exercise as the globe. A missing or incompatible exercise falls back to calculation. Current alerts and individual conversations are never served from this exercise cache.
- Image searches run in parallel. Slow or missing sources can leave gaps. The result identifies incomplete coverage or reference imagery.
- The backend targets 3.05 seconds in total, with up to 2.5 seconds of that budget for an optional model. If the model is slow, BRUNO keeps available tool results. The browser stops waiting for the request at 3.6 seconds. A timeout gives an explicit notice and releases the chat. A user cancellation suppresses late actions.
- The four-second target excludes microphone transcription, time to speak a whole reply, page startup and the completion of any separate simulation launched in the dashboard. Busy devices and external services can cause delays. A general-purpose AI model must already be configured to answer questions outside BRUNO's built-in tools and explanations. The ZIP includes no API keys.

### Verification notes

Single-run measurements in a test environment with Chromium and a local API. Times vary by device and configuration. Browser measurements end when reply text is available in the page. The voice case used a simulated transcript and speech service.

| Browser test | Elapsed | Result |
|---|---:|---|
| Loaded catalogue count | 5 ms | Local answer |
| Definition of space debris | 34 ms | Local API answer |
| Comparison of ISS and Hubble | 104 ms | Catalogue comparison |
| Spoken TCA question | 48 ms | Definition passed to speech output |
| Deliberately stalled connection | 3.61 s | Timeout notice, next request succeeded |

In a separate local API test, the first request for the fixed avoidance demo took 0.75 seconds using the saved replay, compared with 4.60 seconds when recalculated. A simulated five-second model delay returned the local ISS result in 2.74 seconds. A question with no matching local answer returned an unavailable notice in 2.51 seconds. These checks do not establish live provider or physical-device performance.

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
| Hand control | Grant camera access. Chat minimises automatically to uncover the globe. Pinch thumb and index finger on one hand and drag to rotate. Pinch both hands and move them apart or together to zoom. Release the pinch, point with only one index finger and hold the cursor on a visible satellite for 0.7 seconds to pin it. |
| Spoken alerts | Opt in to a spoken cue for the top dashboard incident. Repeated identical notices are suppressed for this session. View the dashboard for evidence, source and severity. |
| Simulation | “Run demo eight” opens a simulated battery exercise. “Run an avoidance simulation” requests fictional Demo 9. Keep the backend running for the full investigation. |
| Reports | “Export PDF report” requests a local English-friendly chat summary. The existing PDF engine uses limited character support and short excerpts. Keep original chat text for Telugu and Hindi. |

**Language selector.** English, Telugu and Hindi are available. Short examples include “భూమి చూపించు”, “కక్ష్య చూపించు”, “पूरी पृथ्वी दिखाओ” and “अलर्ट दिखाओ”. Some longer tool responses remain in English. Available speech recognition and voices depend on the browser, network and device.

**Orb colours.** Cyan means ready, green listening, violet analysing, white speaking, yellow simulation, orange warning and red critical review. An urgent incident can take precedence over other colours.

## Select a satellite with your hand

1. Open BRUNO. If you want spoken follow-ups, enable **Hey Bruno** first. Select **Hand control** and allow the camera. The camera bar includes a **Gestures** guide and **Stop camera**.
2. Pinch with both hands, then spread or bring them together to zoom. Release both pinches. Keep just one hand in view and extend its index finger with the other fingers curled.
3. Aim at a marker. The cursor snaps to the nearest visible marker within 16 screen pixels. A 3× diagram shows nearby markers, the selected name, NORAD ID and the position within the group. Only markers in the selected filters on the visible side of the globe can be picked.
4. To choose a neighbour, pause briefly until the preview appears, then slide the fingertip sideways a small distance. Each step changes the highlighted object and restarts the timer. In a group of four or more, slide farther to keep cycling automatically. When the desired ID appears, return horizontally to your starting position. Move vertically to leave the group or lower your hand to cancel.
5. Hold still for 0.7 seconds. The ring fills and the card opens with the predicted trajectory when available. Relax the hand before the next selection.

| Pose | Result |
|---|---|
| Pinch one hand and drag | Rotate the globe |
| Pinch both hands and change their separation | Zoom in or out |
| Hold up index and middle fingers | Enable the selected object's 30-minute trajectory |
| Hold a fist | Hide the card and retain the selected satellite |
| Hold a thumbs-up | Reopen the card |
| Hold a thumbs-down | Deselect |
| Hold one open palm with the thumb spread | Return to whole Earth and clear the selection |

Hold card and trajectory poses for roughly half a second. Deselect and reset take 0.85 seconds. The estimated time starts after a pose is recognised. A tracking gap or changed pose interrupts the timer. The camera processes images locally. Mouse and touch remain available.

Try **“Hey Bruno, explain this satellite”** or **“Hey Bruno, check its collision risk”**. These English commands work with the active selection, including when the card is hidden. You can type the same requests without the wake phrase. The risk answer checks the public encounter snapshot for the next 24 hours. It does not perform a new scan. Stale or missing data cannot establish safety. Country, operator and operational status show as unavailable when the source omits them. Catalogue role descriptions and predicted orbits cannot establish physical spacecraft health.

### Preview

These browser screenshots use simulated hand positions on the catalogue globe.

![Desktop satellite preview](docs/Gesture-desktop.png)

[Phone layout preview](docs/Gesture-phone.png)

## Smoother hand control

BRUNO requests a 480 × 360 camera stream at up to 30 frames per second. Supported browsers run the detector in a Web Worker. Only one frame is processed at a time, so the camera cannot build a queue of old movements. If the browser cannot start the worker or transfer frames, BRUNO runs a slower local detector. Hand control stays optional.

Keep your hand well lit and in view. Move slowly when aiming at a satellite. The cursor fills while you hold the pointing pose, and a tracking interruption resets the hold. Press Escape to stop the camera. Perceived delay depends on the camera, hardware, lighting and the cost of drawing the globe.

### Merging into Antigravity

This ZIP includes the full project. For a clean launch use the Windows steps above. When your working project has newer changes, compare the frontend files below with your copy and merge the changes on a separate branch. Keep your local configuration and dependencies. No new backend service or npm package is required relative to BRUNO Smooth.

- In frontend/src/engine, include gestureSelection.ts, globeTargets.ts, handPoses.ts and selectedObject.ts. Merge the changes to bruno.ts and handTracker.ts.
- In frontend/src/components, include gestureLens.ts. Merge useBruno.ts, DebrisWatchAI.tsx, MissionCard.tsx and WorldGlobe.tsx.
- Merge frontend/src/styles/bruno.css and add frontend/tests/gestures.test.ts. Retain the BRUNO Smooth worker, detector, model and build settings.
- In the frontend folder run `npm.cmd test` and `npm.cmd run build`. Close previous app tabs, restart the preview server and reopen the site. Verify that a sideways change resets the ring and that the chosen NORAD ID matches the card. Test on your own camera before presenting.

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
