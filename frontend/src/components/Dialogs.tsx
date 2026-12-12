import { useEffect, useRef, useState } from "react";
import { runCustomTLEScreening } from "../engine/client";
import { importTle } from "../engine/importTle";
import type { OfflineCacheStatus } from "../engine/client";
import type { ScenarioSimulationResult } from "../types/api";

interface DialogsProps {
  openDialog: "install" | "attribution" | "custom-tle" | null;
  onClose: () => void;
  offlineStatus: OfflineCacheStatus;
  canInstallPrompt: boolean;
  onTriggerInstall: () => Promise<void>;
  onCustomResult: (res: ScenarioSimulationResult) => void;
}

const SAMPLE_PRIMARY_L1 = "1 25544U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  9994";
const SAMPLE_PRIMARY_L2 = "2 25544  51.6300 171.8451 0007313  97.7065 262.4754 15.49733082598321";
const SAMPLE_SEC = `CSS (TIANHE)\n1 48274U 21035A   26339.43265460  .00022282  00000+0  27045-3 0  9995\n2 48274  41.4712   1.2774 0008253 359.6585   0.4247 15.60035577319915`;

export function Dialogs({
  openDialog,
  onClose,
  offlineStatus,
  canInstallPrompt,
  onTriggerInstall,
  onCustomResult,
}: DialogsProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [primName, setPrimName] = useState("ISS (ZARYA)");
  const [primL1, setPrimL1] = useState(SAMPLE_PRIMARY_L1);
  const [primL2, setPrimL2] = useState(SAMPLE_PRIMARY_L2);
  const [secText, setSecText] = useState(SAMPLE_SEC);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importNote, setImportNote] = useState("");

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (openDialog && !dlg.open) {
      dlg.showModal();
    } else if (!openDialog && dlg.open) {
      dlg.close();
    }
  }, [openDialog]);

  // Fallback light-dismiss for browsers lacking HTMLDialogElement.closedBy
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || "closedBy" in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOut = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOut(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOut(e)) dlg.close();
    };
    dlg.addEventListener("pointerdown", onDown);
    dlg.addEventListener("pointerup", onUp);
    return () => {
      dlg.removeEventListener("pointerdown", onDown);
      dlg.removeEventListener("pointerup", onUp);
    };
  }, []);

  const handleClose = () => {
    const dlg = dialogRef.current;
    if (dlg) dlg.returnValue = "";
    setErrorMsg(null);
    setImportNote("");
    onClose();
  };

  async function loadTle(file: File) {
    setErrorMsg(null);
    setImportNote("");
    try {
      if (file.size > 2 * 1024 * 1024) {
        throw Error("Select a TLE file of 2 MB or less.");
      }
      const { first, rest, count } = importTle(await file.text());
      setPrimName(first.name);
      setPrimL1(first.a);
      setPrimL2(first.b);
      setSecText(rest);
      setImportNote(
        count === 1
          ? "Primary loaded. Paste a second object below to compare."
          : `${count} objects loaded. Review them before screening.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to read TLE file.");
    }
  }

  const handleSubmitCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await runCustomTLEScreening({
        primary_name: primName,
        primary_line1: primL1,
        primary_line2: primL2,
        secondary_tles_text: secText,
        window_hours: 6,
        screening_threshold_km: 150,
      });
      onCustomResult(res);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to screen custom TLEs.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="dw-dialog"
      aria-labelledby="dw-dialog-title"
      onClose={handleClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      {openDialog === "install" && (
        <div className="dialog-body">
          <h1 id="dw-dialog-title">Install &amp; Offline Readiness</h1>
          <p>
            <strong>Offline Status:</strong>{" "}
            {offlineStatus === "ready"
              ? "Offline demo ready — UI, Natural Earth II globe tiles, 2D fallback, and all saved scenarios + tracking variants are cached."
              : "Caching offline snapshot assets… keep this tab open until 'Offline demo ready' appears."}
          </p>

          {canInstallPrompt && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => void onTriggerInstall()}
              autoFocus
            >
              Install DebrisWatch Now
            </button>
          )}

          <h2>Android Chrome (Phone / Tablet)</h2>
          <ol>
            <li>Open the HTTPS URL (or localhost port-forwarded over USB) in Chrome.</li>
            <li>Wait until the header pill reads <strong>Offline demo ready</strong>.</li>
            <li>Tap the browser menu (⋮) → <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
            <li>Launch from the Home Screen in standalone mode; airplane mode continues playing all saved scenarios.</li>
          </ol>

          <h2>Windows Edge / Chrome (PC / Laptop)</h2>
          <ol>
            <li>Open the app in Microsoft Edge or Google Chrome over HTTPS or <code>http://127.0.0.1</code>.</li>
            <li>Click the <strong>Install</strong> icon in the address bar (or Menu → <strong>Apps → Install this site as an app</strong>).</li>
            <li>Once installed, you can close the backend and run all saved scenarios and variants offline.</li>
          </ol>

          <form method="dialog" className="dialog-actions">
            <button type="submit" value="close" className="btn-secondary">
              Close
            </button>
          </form>
        </div>
      )}

      {openDialog === "attribution" && (
        <div className="dialog-body">
          <h1 id="dw-dialog-title">Attribution, Safety &amp; Methods</h1>
          <p className="callout callout-info">
            <strong>Civilian Safety Notice:</strong> DebrisWatch is built strictly for civilian orbital safety
            education and simulation. All avoidance maneuvers are simulated; it never connects to or commands real spacecraft.
          </p>
          <ul className="attr-list">
            <li>
              <strong>Orbital Elements:</strong> CelesTrak GP Public TLE Snapshot (https://celestrak.org), fetched 2026-12-06 UTC.
            </li>
            <li>
              <strong>SGP4 Propagation:</strong> <code>python-sgp4</code> (Brandon Rhodes, MIT License),{" "}
              <code>satellite.js</code> (MIT License, Web Worker off-thread evaluation), and DOP853 numerical J2/Drag integrator (SciPy).
            </li>
            <li>
              <strong>Collision Probability:</strong> 2D Encounter B-Plane integral (Foster 1992 / Alfano 2005) labeled <em>Simulated Pc</em>; public TLE events strictly show <em>Pc unavailable</em>.
            </li>
            <li>
              <strong>3D Globe &amp; Earth Imagery:</strong> CesiumJS (Apache-2.0) with locally bundled Natural Earth II imagery tiles (Tom Patterson, Public Domain) and NASA Earth Observatory Blue Marble (via three-globe) — zero map tokens required.
            </li>
            <li>
              <strong>Mission Role Data:</strong> Adapted from Jonathan McDowell’s GCAT Payload Catalog (CC BY) and CelesTrak SOCRATES.
            </li>
            <li>
              <strong>Web Engineering:</strong> React, TypeScript, Vite, and Modern Web Guidance UI accessibility &amp; caching patterns.
            </li>
          </ul>
          <form method="dialog" className="dialog-actions">
            <button type="submit" value="close" className="btn-primary" autoFocus>
              Close
            </button>
          </form>
        </div>
      )}

      {openDialog === "custom-tle" && (
        <div className="dialog-body">
          <h1 id="dw-dialog-title">Online Custom TLE Screening (SGP4)</h1>
          <p className="panel-sub">
            Requires active FastAPI connection. Custom TLE inputs lack covariance &amp; size data, so results strictly report{" "}
            <strong>Pc unavailable</strong> and Screening Priority.
          </p>
          <form onSubmit={(e) => void handleSubmitCustom(e)} className="tle-form">
            <label htmlFor="tle-file">Import .tle or .txt file</label>
            <input
              id="tle-file"
              type="file"
              accept=".tle,.txt,.3le,text/plain"
              disabled={loading}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) void loadTle(file);
              }}
            />
            <small>
              The first object is the primary; additional objects are compared with it. Sent to your backend only on submit.
            </small>
            {importNote && <p role="status">{importNote}</p>}
            <label htmlFor="custom-prim-name">Primary Object Name</label>
            <input
              id="custom-prim-name"
              type="text"
              value={primName}
              onChange={(e) => setPrimName(e.target.value)}
              required
            />
            <label htmlFor="custom-prim-l1">Primary TLE Line 1 (69 chars)</label>
            <input
              id="custom-prim-l1"
              type="text"
              value={primL1}
              onChange={(e) => setPrimL1(e.target.value)}
              className="mono-input"
              required
            />
            <label htmlFor="custom-prim-l2">Primary TLE Line 2 (69 chars)</label>
            <input
              id="custom-prim-l2"
              type="text"
              value={primL2}
              onChange={(e) => setPrimL2(e.target.value)}
              className="mono-input"
              required
            />
            <label htmlFor="custom-sec-tles">Secondary TLE Catalog Block(s)</label>
            <textarea
              id="custom-sec-tles"
              rows={4}
              value={secText}
              onChange={(e) => setSecText(e.target.value)}
              className="mono-input"
              required
            />
            {errorMsg && (
              <div role="alert" className="callout callout-critical">
                {errorMsg}
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn-ghost" onClick={handleClose}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? "Screening…" : "Run Online SGP4 Screen"}
              </button>
            </div>
          </form>
        </div>
      )}
    </dialog>
  );
}
