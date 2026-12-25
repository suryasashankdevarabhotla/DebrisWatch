/**
 * DebrisWatch AI — Floating Lower-Right AI Orb + Glassmorphism Conversational Window (Window C).
 * Includes: 10 interactive welcome suggestions, satellite-aware context chip, SSE streaming,
 * rich cards/tables/charts/imagery slider, drag/resize/min/max/history/copy/regenerate/stop,
 * image & file upload, and English/Telugu/Hindi Web Speech voice STT + TTS.
 */
import { useEffect, useRef, useState } from "react";
import { fetchAIStatus, quickAnswer, sendAIChatStream } from "../engine/aiClient";
import { downloadReportFile } from "../engine/reports";
import type {
  AIActionCard,
  AIClientCommand,
  AIRichBlock,
  AISelectedSatelliteContext,
  AIStatusInfo,
  AIUploadedAttachment,
  ChatMessageItem,
  SupportedLanguage,
} from "../types/ai";
import type { Satellite } from "../engine/world";
import "../styles/ai.css";

import { BrunoOrb, tones, type OrbPhase } from "./BrunoOrb";
import { useBrunoVoice, useHands, type AlertTone } from "./useBruno";
import { command, localAction, type GlobeControl } from "../engine/bruno";
import "../styles/bruno.css";

const WELCOME_SUGGESTIONS: Array<{ label: string; prompt: string }> = [
  { label: "Explore a satellite", prompt: "Show me the International Space Station" },
  { label: "Check collision risks", prompt: "Which satellite is currently at the highest predicted collision risk?" },
  { label: "Investigate an emergency", prompt: "Run a simulated battery thermal emergency" },
  { label: "Analyse satellite imagery", prompt: "Show the latest available satellite image of Kakinada" },
  { label: "Run a simulation", prompt: "Run a simulation and show me the best available avoidance option." },
  { label: "Track a rocket launch", prompt: "Show all upcoming rocket launches." },
  { label: "View historical collisions", prompt: "Replay the 2009 satellite collision." },
  { label: "Analyse space debris", prompt: "What happens if tracking accuracy decreases?" },
  { label: "Explore a location", prompt: "Take me to Point Nemo." },
  { label: "Generate a report", prompt: "Generate a report summarizing our investigation." },
];

function formatSimpleMarkdown(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code style='background:rgba(0,229,255,0.12);padding:1px 4px;border-radius:4px'>$1</code>")
    .replace(/\n/g, "<br/>");
}

function ImagerySliderBlock({ data }: { data: Record<string, unknown> }) {
  const [splitPct, setSplitPct] = useState(50);
  const scenes = (data.scenes as Array<Record<string, unknown>>) ?? [];
  const leftUrl = (scenes[0]?.preview_url as string) || "/earth.jpg";
  const rightUrl = (scenes[1]?.preview_url as string) || "/earth.jpg";

  return (
    <div>
      <p style={{ margin: "0 0 5px", color: "#cde6ff" }}>{String(data.status_message ?? data.summary ?? "")}</p>
      {scenes.length >= 2 && (
        <>
          <div className="dw-ai-compare-wrap" aria-label="Before and after imagery comparison slider">
            <img src={rightUrl} alt="Reference / prior layer" />
            <img
              src={leftUrl}
              alt="Latest / primary layer"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, color: "#aab8cc" }}>
            Compare slider ({splitPct}%)
            <input
              type="range"
              min={5}
              max={95}
              value={splitPct}
              onChange={(e) => setSplitPct(Number(e.target.value))}
              style={{ flex: 1 }}
            />
          </label>
        </>
      )}
      {scenes.map((s, idx) => (
        <div key={idx} style={{ marginTop: 4, fontSize: 10.5, color: "#b6cee5" }}>
          <strong>{String(s.label)}</strong> · {String(s.imagery_kind).toUpperCase()}
          {s.acquisition_date_utc ? ` · ${String(s.acquisition_date_utc).slice(0, 10)}` : ""}
          {s.cloud_cover_pct != null ? ` · Cloud ${String(s.cloud_cover_pct)}%` : ""}
          <div style={{ color: "#8fa7c0" }}>{String(s.source)}</div>
        </div>
      ))}
    </div>
  );
}

function RichBlockView({ block }: { block: AIRichBlock }) {
  const d = block.data;
  if (block.kind === "comparison_table") {
    const headers = (d.headers as string[]) ?? [];
    const rows = (d.rows as Array<Array<string | number>>) ?? [];
    return (
      <div className="dw-ai-rich-card">
        <h4>{block.title}</h4>
        <div className="dw-ai-table-wrap">
          <table className="dw-ai-table">
            <thead>
              <tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>{r.map((c, j) => <td key={j}>{String(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
  if (block.kind === "chart_bars") {
    const bars = (d.bars as Array<{ label: string; value: number; color: string }>) ?? [];
    const maxV = Math.max(0.01, ...bars.map((b) => b.value));
    return (
      <div className="dw-ai-rich-card">
        <h4>{block.title}</h4>
        {bars.map((b, i) => (
          <div key={i} className="dw-ai-bar-row">
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.label}</span>
            <div className="dw-ai-bar-track">
              <div className="dw-ai-bar-fill" style={{ width: `${Math.min(100, (b.value / maxV) * 100)}%`, background: b.color }} />
            </div>
            <span style={{ textAlign: "right" }}>{b.value.toFixed(2)}</span>
          </div>
        ))}
      </div>
    );
  }
  if (block.kind === "imagery_preview") {
    return (
      <div className="dw-ai-rich-card">
        <h4>{block.title}</h4>
        <ImagerySliderBlock data={d} />
      </div>
    );
  }
  return (
    <div className="dw-ai-rich-card">
      <h4>{block.title}</h4>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "3px 8px", fontSize: 11 }}>
        {Object.entries(d)
          .filter(([, v]) => v !== null && v !== undefined && typeof v !== "object")
          .slice(0, 8)
          .map(([k, v]) => (
            <div key={k}>
              <span style={{ color: "#93b4d4" }}>{k.replaceAll("_", " ")}: </span>
              <strong>{String(v)}</strong>
            </div>
          ))}
      </div>
    </div>
  );
}

export interface DebrisWatchAIProps {
  controls:GlobeControl;
  alarm:AlertTone|null;
  open: boolean;
  setOpen: (v: boolean) => void;
  selectedSatellite: AISelectedSatelliteContext | null;
  activeAlert?: Record<string, unknown> | null;
  activeScanSummary?: Record<string, unknown> | null;
  onClearSelectedSatellite: () => void;
  externalPromptQueue: { id: number; text: string } | null;
  catalogRows: Satellite[];
  onExecuteCommand: (cmd: AIClientCommand) => void;
}

export function DebrisWatchAI({
  controls,alarm,
  open,
  setOpen,
  selectedSatellite,
  activeAlert = null,
  activeScanSummary = null,
  onClearSelectedSatellite,
  externalPromptQueue,
  catalogRows,
  onExecuteCommand,
}: DebrisWatchAIProps) {
  const [aiStatus, setAiStatus] = useState<AIStatusInfo | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [savedSessions, setSavedSessions] = useState<Array<{ id: string; title: string; items: ChatMessageItem[] }>>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState<SupportedLanguage>(() => {
    try {
      const s = localStorage.getItem("dw_ai_lang");
      if (s === "te" || s === "hi" || s === "en") return s;
    } catch {
      // ignore
    }
    return "en";
  });
  const [streaming, setStreaming] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== "undefined" ? Math.max(16, window.innerWidth - 446) : 840,
    y: typeof window !== "undefined" ? Math.max(66, window.innerHeight - Math.min(window.innerHeight * 0.72, 690) - 24) : 90,
  }));
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 424, h: 520 });
  const [attachment, setAttachment] = useState<AIUploadedAttachment | null>(null);
  const [externalUploadConsent, setExternalUploadConsent] = useState(false);

  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  function stopAnswer() {
    if (!abortRef.current) return;
    abortRef.current.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages(prev => prev.map((m, i) => i === prev.length - 1 && m.role === "assistant" && !m.response
      ? { ...m, content: "Request stopped." } : m));
  }
  useEffect(() => {
    if (!open) stopAnswer();
    return () => { abortRef.current?.abort(); };
  }, [open]);

  const endRef = useRef<HTMLDivElement>(null);
  const lastExtIdRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchAIStatus().then(setAiStatus);
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem("dw_ai_lang", language);
    } catch {
      // ignore
    }
  }, [language]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    if (externalPromptQueue && externalPromptQueue.id !== lastExtIdRef.current) {
      lastExtIdRef.current = externalPromptQueue.id;
      setOpen(true);
      setMinimized(false);
      void submitMessage(externalPromptQueue.text);
    }
  });

  const hands=useHands(open,controls,setStatusNotice);
  const cameraMinimized = useRef(false);
  useEffect(() => {
    if (hands.enabled && !cameraMinimized.current) {
      setMaximized(false);
      setMinimized(true);
    } else if (cameraMinimized.current && !hands.enabled) setMinimized(false);
    cameraMinimized.current = hands.enabled;
  }, [hands.enabled]);
  const voice=useBrunoVoice(open, language, streaming, alarm, phrase=>{
    if(attachment || input.trim()){
      setStatusNotice("Finish or clear the draft before sending a voice command.");
      return;
    }
    setMinimized(false);
    void submitMessage(phrase);
  },setStatusNotice);
  const phase:OrbPhase = alarm?.level === "Critical" ? "Critical" :
    voice.speaking ? "Speaking" : streaming ? "Analysing" :
    voice.listening ? "Listening" : alarm?.level ?? "Ready";

  function exportConversationReport() {
    downloadReportFile(
      "DebrisWatch_AI_Conversation_Report",
      "pdf",
      {
        kind: "conversation_summary",
        title: "DebrisWatch AI Investigation & Conversation Summary",
        summaryRows: [
          { label: "Total Turns", value: String(messages.length) },
          { label: "Selected Satellite", value: selectedSatellite ? `${selectedSatellite.object_name} (${selectedSatellite.norad_id ?? "N/A"})` : "None" },
          { label: "AI Mode", value: aiStatus?.label ?? "Local Assistant Mode" },
        ],
        tableHeaders: ["Role", "Time UTC", "Message"],
        tableRows: messages.slice(-30).map((m) => [m.role, m.timestampUtc.slice(11, 19), m.content.slice(0, 140)]),
        rawObject: { selectedSatellite, messages },
      },
      {
        generatedUtc: new Date().toISOString(),
        source: "DebrisWatch AI Session Transcript",
        modelVersion: aiStatus?.model ?? "debriswatch-tool-planner-v1",
        classification: "MIXED — CHECK PER-MESSAGE PROVENANCE TAGS",
        assumptions: ["Every numerical claim originates from DebrisWatch tool engines."],
        limitations: ["AI explanations do not replace certified operator conjunction assessments."],
      }
    );
  }

  async function submitMessage(rawText?: string) {
    const text = (rawText ?? input).trim();
    if ((!text && !attachment) || streaming || abortRef.current) return;
    voice.stopSpeaking();
    const userMsgText = text || `Analyse uploaded file: ${attachment?.filename}`;
    const userItem: ChatMessageItem = {
      id: `u-${Date.now()}`,
      role: "user",
      content: userMsgText,
      timestampUtc: new Date().toISOString(),
      attachmentName: attachment?.filename,
    };
    const asstId = `a-${Date.now() + 1}`;
    const asstPlaceholder: ChatMessageItem = {
      id: asstId,
      role: "assistant",
      content: "Thinking with DebrisWatch orbital tools…",
      timestampUtc: new Date().toISOString(),
    };
    const instant = attachment ? null : quickAnswer(text, language, selectedSatellite, catalogRows.length);
    if (instant) {
      setMessages(prev => [...prev, userItem, {...asstPlaceholder, content: instant}]);
      setInput(""); setStatusNotice(null); setShowHistory(false);
      voice.speak(instant);
      return;
    }
    const local=attachment ? null : command(text);
    if(local){
      const reply=localAction(local,controls,catalogRows,!!selectedSatellite,language,exportConversationReport,()=>{
        onExecuteCommand({command:"toggle_point_nemo",params:{visible:true}});
        onExecuteCommand({command:"fly_to_location",params:{lat:-48.8767,lon:-123.39,alt_m:2600000}});
      });
      setMessages(prev=>[...prev,userItem,{...asstPlaceholder,content:reply}]);
      setInput("");setStatusNotice(null);setShowHistory(false);
      if(local==="screen"||local==="alerts"||local==="demo8")setMinimized(true);
      voice.speak(reply);
      return;
    }
    const usedAttachment = attachment;
    const usedConsent = externalUploadConsent;
    setMessages((prev) => [...prev, userItem, asstPlaceholder]);
    setInput("");
    setAttachment(null);
    setExternalUploadConsent(false);
    setStreaming(true);
    setStatusNotice(null);

    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const resp = await sendAIChatStream({
        message: userMsgText,
        language,
        selectedSatellite,
        activeAlert,
        activeScanSummary,
        history: messages.slice(-8).map((m) => ({ role: m.role, content: m.content, timestamp_utc: m.timestampUtc })),
        attachment: usedAttachment,
        externalUploadConsent: usedConsent,
        catalogRows,
        signal: ac.signal,
        onChunk: (partial) => {
          if (ac.signal.aborted || abortRef.current !== ac) return;
          setMessages((prev) => prev.map((it) => (it.id === asstId ? { ...it, content: partial } : it)));
        },
      });
      if (ac.signal.aborted || abortRef.current !== ac) return;
      setMessages((prev) =>
        prev.map((it) => (it.id === asstId ? { ...it, content: resp.reply, response: resp } : it))
      );
      if (resp.status === "offline") {
        setAiStatus((prev) => ({
          status: "offline",
          label: "Offline Mode · Local Rules",
          provider: "browser-offline-fallback",
          model: "local-rules",
          vision_available: false,
          vision_mode: "Offline",
          voice_provider: prev?.voice_provider ?? "browser",
          api_key_configured: false,
        }));
      }
      for (const cmd of resp.commands) {
        if(cmd.command==="generate_report")exportConversationReport();
        else {
          if(["open_global_screening","open_launch_monitor"].includes(cmd.command))setMinimized(true);
          onExecuteCommand(cmd);
        }
      }
      voice.speak(resp.reply);
    } catch (err) {
      if (!ac.signal.aborted) {
        setMessages((prev) =>
          prev.map((it) =>
            it.id === asstId
              ? { ...it, content: err instanceof Error ? err.message : "Request failed." }
              : it
          )
        );
      }
    } finally {
      if(abortRef.current===ac){setStreaming(false);abortRef.current=null;}
    }
  }

  function handleActionClick(act: AIActionCard) {
    if (act.action_type === "generate_report") {
      exportConversationReport();
    } else if (act.prompt) {
      void submitMessage(act.prompt);
    } else if (act.command) {
      onExecuteCommand(act.command);
    }
  }

  function startNewConversation() {
    stopAnswer();
    if (messages.length > 0) {
      setSavedSessions((prev) => [
        { id: `s-${Date.now()}`, title: messages[0].content.slice(0, 38), items: messages },
        ...prev.slice(0, 9),
      ]);
    }
    setMessages([]);
    setShowHistory(false);
  }

  function startDrag(ev: React.PointerEvent<HTMLDivElement>) {
    if (maximized || window.innerWidth <= 860) return;
    const startX = ev.clientX;
    const startY = ev.clientY;
    const origX = pos.x;
    const origY = pos.y;
    const onMove = (e: PointerEvent) => {
      setPos({
        x: Math.max(8, Math.min(window.innerWidth - 260, origX + (e.clientX - startX))),
        y: Math.max(8, Math.min(window.innerHeight - 64, origY + (e.clientY - startY))),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startResize(ev: React.PointerEvent<HTMLDivElement>) {
    ev.stopPropagation();
    const sx = ev.clientX;
    const sy = ev.clientY;
    const ow = size.w;
    const oh = size.h;
    const onMove = (e: PointerEvent) => {
      setSize({
        w: Math.max(320, Math.min(window.innerWidth - 28, ow + (e.clientX - sx))),
        h: Math.max(360, Math.min(window.innerHeight - 28, oh + (e.clientY - sy))),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleFilePick(file: File | undefined) {
    if (!file) return;
    if (file.size > 6_000_000) {
      setStatusNotice("File exceeds 6 MB limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? "");
      setAttachment({
        filename: file.name,
        mime_type: file.type || "application/octet-stream",
        size_bytes: file.size,
        data_base64: file.type.startsWith("image/") ? res : undefined,
        text_excerpt: file.type.startsWith("text/") ? res.slice(0, 1200) : undefined,
      });
    };
    if (file.type.startsWith("image/")) reader.readAsDataURL(file);
    else reader.readAsText(file);
  }

  const statusTone = aiStatus?.status === "ai_connected" ? "" : aiStatus?.status === "offline" ? "offline" : "local";

  return (
    <>
      {hands.enabled && <div className="bruno-camera" role="status">
        <span><b>Camera · {hands.status}</b><small>Pinch to rotate · Two pinches to zoom</small></span>
        <details className="gesture-help">
          <summary>Gestures</summary>
          <div>
            <b>Hand controls</b>
            <p>Point at a marker. Hold for 0.7 s to pin the previewed NORAD ID. Slide sideways to cycle nearby satellites. Slide farther in large groups to keep cycling, then return to the starting point to pin. Move vertically to aim again.</p>
            <p>Pinch and drag to rotate. Spread two pinches to zoom in, or bring them together to zoom out.</p>
            <p>Hold one pose at a time. Release between actions.</p>
            <dl>
              <dt>Two fingers</dt><dd>Show trajectory</dd>
              <dt>Thumbs up</dt><dd>Open card</dd>
              <dt>Fist</dt><dd>Hide card</dd>
              <dt>Thumbs down</dt><dd>Deselect</dd>
              <dt>Open palm</dt><dd>Whole Earth</dd>
            </dl>
          </div>
        </details>
        <button type="button" onClick={hands.toggle}>Stop camera</button>
      </div>}
      {hands.enabled && <div aria-hidden hidden ref={hands.cursor} className="bruno-cursor" style={{left:0,top:0}}/>}
      {hands.enabled && <div aria-hidden hidden ref={hands.lens} className="gesture-lens">
        <canvas width={160} height={160}/>
        <div><strong/><span/><small/></div>
      </div>}
      {!open && (
        <button
          type="button"
          className="dw-ai-orb"
          aria-label="Ask DebrisWatch AI"
          title={"BRUNO · "+phase+" · Ask DebrisWatch AI"}
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
        >
          <BrunoOrb phase={phase}/>
          <span className="bruno-caption" style={{color:tones[phase]}}>{phase==="Ready"?"BRUNO":phase}</span>
        </button>
      )}

      {open && (
        <section
          className={"dw-ai-window" + (maximized ? " maximized" : "") + (minimized ? " minimized" : "")}
          style={!maximized && !minimized ? { left: pos.x, top: pos.y, width: size.w, height: size.h } : minimized ? { left: pos.x, top: pos.y } : undefined}
          role="dialog"
          aria-modal="false"
          aria-label="DebrisWatch AI Assistant"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <header className="dw-ai-header" onPointerDown={startDrag}>
            <div className="dw-ai-title-wrap">
              <BrunoOrb phase={phase}/>
              <div>
                <h2>BRUNO</h2>
                <small role="status" style={{color:tones[phase]}}>{voice.armed?"Say your command":phase==="Ready"?"Mission assistant":phase}</small>
              </div>
            </div>
            <div className="dw-ai-controls" onPointerDown={(e) => e.stopPropagation()}>
              <button className="dw-ai-icon-btn" title="New conversation" aria-label="New conversation" onClick={startNewConversation}>＋</button>
              <button className="dw-ai-icon-btn" title="Conversation history" aria-label="Conversation history" onClick={() => setShowHistory((s) => !s)}>☰</button>
              <button className="dw-ai-icon-btn" title="Clear conversation" aria-label="Clear conversation" onClick={() => { stopAnswer(); setMessages([]); }}>⌫</button>
              <button className="dw-ai-icon-btn" title={minimized ? "Restore" : "Minimise"} aria-label={minimized ? "Restore AI chat" : "Minimise AI chat"} onClick={() => { setMinimized((m) => !m); if (maximized) setMaximized(false); }}>{minimized ? "□" : "−"}</button>
              <button className="dw-ai-icon-btn" title={maximized ? "Restore size" : "Maximise"} aria-label={maximized ? "Restore size" : "Maximise AI chat"} onClick={() => { setMaximized((m) => !m); setMinimized(false); }}>{maximized ? "❐" : "⤢"}</button>
              <button className="dw-ai-icon-btn" title="Close" aria-label="Close AI assistant" onClick={() => setOpen(false)}>×</button>
            </div>
          </header>

          {!minimized && (
            <>
              <div className="dw-ai-subbar">
                <span className={"dw-ai-status-pill " + statusTone}>
                  {aiStatus?.label ?? "Local Assistant Mode"}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <select
                    className="dw-ai-lang-select"
                    aria-label="AI Language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                  >
                    <option value="en">English</option>
                    <option value="te">తెలుగు</option>
                    <option value="hi">हिन्दी</option>
                  </select>
                  <button
                    className="dw-ai-icon-btn"
                    style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
                    onClick={voice.toggleReply} aria-pressed={voice.readReplies} aria-label="Speak replies"
                    title="Toggle voice speech output"
                  >
                    {voice.readReplies ? "🔊" : "🔇"}
                  </button>
                </div>
              </div>

              <div className="bruno-tools">
                <button disabled={!controls.available} aria-pressed={hands.enabled}
                  onClick={hands.toggle} title="Use this device’s camera for gestures">{hands.enabled?"Stop hands":"Hand control"}</button>
                <button aria-pressed={voice.mic==="wake"} onClick={()=>voice.toggle("wake")}>
                  {voice.mic==="wake"?"Stop wake mic":"Hey Bruno"}</button>
                <button aria-pressed={voice.announce} onClick={voice.toggleAlerts}>Spoken alerts</button>
              </div>
              {selectedSatellite && (
                <div className="dw-ai-context-chip" role="status">
                  <span>
                    Selected satellite: <strong>{selectedSatellite.object_name}</strong> | NORAD {selectedSatellite.norad_id ?? "N/A"}
                  </span>
                  <button onClick={onClearSelectedSatellite} aria-label="Remove satellite context">×</button>
                </div>
              )}

              {showHistory ? (
                <div className="dw-ai-messages">
                  <strong style={{ fontSize: 12, color: "#93c5fd" }}>Conversation History</strong>
                  {savedSessions.length === 0 ? (
                    <small style={{ color: "#94a3b8" }}>No previous sessions saved yet.</small>
                  ) : (
                    savedSessions.map((s) => (
                      <button
                        key={s.id}
                        className="dw-ai-sug-card"
                        onClick={() => { stopAnswer(); setMessages(s.items); setShowHistory(false); }}
                      >
                        {s.title}… ({s.items.length} turns)
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div className="dw-ai-messages">
                  {messages.length === 0 && (
                    <div className="dw-ai-welcome">
                      <p><strong>What would you like to explore?</strong></p>
                      <p>Try “Track the ISS”, then “Show its trajectory”.</p>
                      <p className="bruno-hint">Hand control uses your camera locally. Hey Bruno keeps the mic on for wake phrases. Your browser may use online speech recognition.</p>
                      <div className="dw-ai-suggestions-grid">
                        {WELCOME_SUGGESTIONS.map((s) => (
                          <button key={s.label} className="dw-ai-sug-card" onClick={() => void submitMessage(s.prompt)}>
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {messages.map((m, idx) => (
                    <article key={m.id} className={"dw-ai-msg " + m.role}>
                      {m.attachmentName && (
                        <div style={{ fontSize: 10.5, color: "#93c5fd", marginBottom: 4 }}>
                          📎 {m.attachmentName}
                        </div>
                      )}
                      <div dangerouslySetInnerHTML={{ __html: formatSimpleMarkdown(m.content) }} />

                      {m.response?.blocks.map((b, bi) => (
                        <RichBlockView key={bi} block={b} />
                      ))}

                      {m.response && m.response.actions.length > 0 && (
                        <div className="dw-ai-actions-row">
                          {m.response.actions.map((act, ai) => (
                            <button key={ai} className="dw-ai-action-chip" onClick={() => handleActionClick(act)}>
                              {act.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {m.response?.technical_explanation && (
                        <details className="dw-ai-tech">
                          <summary>Technical details &amp; uncertainty</summary>
                          <p style={{ margin: "4px 0" }}>{m.response.technical_explanation}</p>
                          <p style={{ margin: "4px 0", color: "#9db7d1" }}>Confidence: {m.response.confidence_note}</p>
                          <p style={{ margin: "4px 0", color: "#9db7d1" }}>Sources: {m.response.sources.join(" · ")}</p>
                        </details>
                      )}

                      {m.response && (
                        <div className="dw-ai-msg-meta">
                          {m.response.provenance_tags.map((tag) => (
                            <span key={tag} className={"dw-ai-prov-tag " + tag}>
                              {tag.replaceAll("_", " ")}
                            </span>
                          ))}
                          <span>{m.timestampUtc.slice(11, 19)} UTC</span>
                        </div>
                      )}

                      {m.role === "assistant" && (
                        <div className="dw-ai-msg-tools">
                          <button onClick={() => navigator.clipboard?.writeText(m.content)}>Copy</button>
                          {idx === messages.length - 1 && idx > 0 && (
                            <button onClick={() => void submitMessage(messages[idx - 1].content)}>Regenerate</button>
                          )}
                          <button onClick={exportConversationReport}>PDF Report</button>
                        </div>
                      )}
                    </article>
                  ))}
                  <div ref={endRef} />
                </div>
              )}

              <footer className="dw-ai-composer">
                {attachment && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div className="dw-ai-context-chip" style={{ margin: 0 }}>
                      <span>📎 {attachment.filename} ({(attachment.size_bytes / 1024).toFixed(1)} KB)</span>
                      <button onClick={() => { setAttachment(null); setExternalUploadConsent(false); }} aria-label="Remove attachment">×</button>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 10, color: "#9eb8d4" }}>
                      <input
                        type="checkbox"
                        checked={externalUploadConsent}
                        onChange={(e) => setExternalUploadConsent(e.target.checked)}
                      />
                      Allow sending attachment to configured external AI/vision provider (off = local analysis only)
                    </label>
                  </div>
                )}
                {statusNotice && <small style={{ color: "#fde68a", fontSize: 10.5 }}>{statusNotice}</small>}
                <div className="dw-ai-input-row">
                  <textarea
                    rows={1}
                    value={input}
                    placeholder="Ask about satellites, risks, imagery…"
                    aria-label="Message DebrisWatch AI"
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void submitMessage();
                      }
                    }}
                  />
                  {streaming ? (
                    <button className="dw-ai-send-btn" onClick={stopAnswer}>
                      Stop
                    </button>
                  ) : (
                    <button className="dw-ai-send-btn" onClick={() => void submitMessage()}>
                      Send
                    </button>
                  )}
                </div>
                <div className="dw-ai-composer-tools">
                  <div style={{ display: "flex", gap: 5 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,.json,.geojson,.csv,.txt"
                      style={{ display: "none" }}
                      onChange={(e) => handleFilePick(e.target.files?.[0])}
                    />
                    <button type="button" onClick={() => fileInputRef.current?.click()} title="Upload satellite image or file">
                      📎 Image/File
                    </button>
                    <button type="button" className={voice.listening ? "listening" : ""} disabled={streaming} onClick={()=>voice.toggle("once")} title="Speak and send one command (English / Telugu / Hindi)">
                      {voice.mic==="once" ? "Stop mic" : "Voice"}
                    </button>
                    {voice.speaking && (
                      <button type="button" onClick={voice.stopSpeaking}>Stop Voice</button>
                    )}
                  </div>
                  <button type="button" onClick={exportConversationReport}>Export PDF</button>
                </div>
              </footer>

              <div className="dw-ai-resize-handle" onPointerDown={startResize} aria-hidden="true" />
            </>
          )}
        </section>
      )}
    </>
  );
}
