/**
 * Window B — Compact Glass Floating Window for Alerts, Emergency 15-Point Investigation & Recovery Simulations.
 * Automatically positions alongside Window A (MissionCard) without overlapping, and communicates directly with Window C (DebrisWatch AI).
 */
import { useState } from "react";
import type { AIEmergencyInvestigation } from "../types/ai";
import { downloadReportFile } from "../engine/reports";
import "../styles/ai.css";

interface SatelliteAlertsWindowProps {
  investigation: AIEmergencyInvestigation;
  hasWindowA: boolean;
  onInvestigateWithAI: (prompt: string) => void;
  onRunSimulation: () => void;
  onViewEncounter: () => void;
  onViewTrajectory: () => void;
  onAcknowledge: () => void;
  onClose: () => void;
}

export function SatelliteAlertsWindow({
  investigation,
  hasWindowA,
  onInvestigateWithAI,
  onRunSimulation,
  onViewEncounter,
  onViewTrajectory,
  onAcknowledge,
  onClose,
}: SatelliteAlertsWindowProps) {
  const [tab, setTab] = useState<"summary" | "params" | "qa15">("summary");
  const sevCls = `dw-sev8 dw-sev8-${investigation.severity.toLowerCase()}`;

  function exportReport() {
    downloadReportFile(
      `DebrisWatch_Investigation_${investigation.investigation_id}`,
      "pdf",
      {
        kind: "emergency_investigation",
        title: investigation.emergency_type,
        summaryRows: [
          { label: "Satellite", value: `${investigation.satellite_name} (${investigation.norad_id ?? "SIM"})` },
          { label: "Severity", value: investigation.severity_label },
          { label: "Headline", value: investigation.headline },
          { label: "Recommended Option", value: investigation.recommended_option ?? "None certified" },
          { label: "Uncertainty", value: investigation.remaining_uncertainty },
        ],
        tableHeaders: ["Question", "Finding"],
        tableRows: investigation.answers_15.map((x) => [x.q, x.a]),
        rawObject: investigation,
      },
      {
        generatedUtc: new Date().toISOString(),
        source: investigation.sources.join("; "),
        modelVersion: "DebrisWatch-AI-Investigation-v1",
        classification: investigation.is_simulation ? "SIMULATION / EXERCISE" : "PUBLIC / OPERATOR RECORD",
        assumptions: ["Values come strictly from backend tool engines."],
        limitations: [investigation.remaining_uncertainty],
      }
    );
  }

  return (
    <aside
      className={"dw-alerts-win " + (hasWindowA ? "" : "solo")}
      role="region"
      aria-label="Alerts and simulation investigation window"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header>
        <div>
          <span className={sevCls}>{investigation.severity_label}</span>
          <h3>{investigation.satellite_name}</h3>
        </div>
        <button className="dw-ai-icon-btn" onClick={onClose} aria-label="Close alerts window">
          ×
        </button>
      </header>

      <div style={{ display: "flex", gap: 4, padding: "6px 12px 0" }}>
        {(["summary", "params", "qa15"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: "4px 6px",
              fontSize: 11,
              borderRadius: 8,
              border: "1px solid rgba(148,197,255,0.2)",
              background: tab === t ? "rgba(0,229,255,0.2)" : "rgba(10,22,42,0.55)",
              color: "#eef6ff",
              cursor: "pointer",
            }}
          >
            {t === "summary" ? "Overview" : t === "params" ? "Parameters" : "15-Point Q&A"}
          </button>
        ))}
      </div>

      <div className="dw-alerts-win-body">
        {tab === "summary" && (
          <>
            <p style={{ margin: 0, lineHeight: 1.45 }}>{investigation.headline}</p>
            <div className="dw-ai-rich-card" style={{ marginTop: 2 }}>
              <h4>Preferred Simulated Recovery / Action</h4>
              <strong style={{ color: "#86efac" }}>
                {investigation.recommended_option ?? "No qualifying option certified"}
              </strong>
              <p style={{ margin: "4px 0 0", color: "#aab8cc", fontSize: 11 }}>
                {investigation.remaining_uncertainty}
              </p>
            </div>
            <div style={{ fontSize: 10.5, color: "#9eb4cb" }}>
              Sources: {investigation.sources.join(" · ")}
            </div>
          </>
        )}

        {tab === "params" && (
          <div className="dw-ai-table-wrap">
            <table className="dw-ai-table">
              <thead>
                <tr>
                  <th>Parameter</th>
                  <th>Expected</th>
                  <th>Observed</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {investigation.affected_parameters.map((p, i) => (
                  <tr key={i}>
                    <td>{p.parameter}</td>
                    <td>{p.expected}</td>
                    <td>{p.observed}</td>
                    <td>{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === "qa15" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {investigation.answers_15.map((qa, i) => (
              <div key={i} style={{ padding: "5px 7px", borderRadius: 8, background: "rgba(5,13,28,0.65)", border: "1px solid rgba(148,197,255,0.14)" }}>
                <strong style={{ display: "block", fontSize: 11, color: "#7dd3fc" }}>{qa.q}</strong>
                <span style={{ fontSize: 11.2, color: "#e5f1fc" }}>{qa.a}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <footer>
        <button
          className="primary"
          onClick={() =>
            onInvestigateWithAI(
              !investigation.is_simulation ? "Investigate this alert" : `Investigate the ${investigation.emergency_type} for ${investigation.satellite_name} and explain the best recovery option.`
            )
          }
        >
          Investigate with AI
        </button>
        {investigation.is_simulation && <button onClick={onRunSimulation}>Run simulation</button>}
        {investigation.is_simulation && <button onClick={onViewEncounter}>View encounter</button>}
        <button onClick={onViewTrajectory}>View trajectory</button>
        <button onClick={exportReport}>Generate report</button>
        <button onClick={onAcknowledge}>Acknowledge</button>
      </footer>
    </aside>
  );
}
