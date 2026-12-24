import { useEffect, useRef, useState } from "react";
import type { SupportedLanguage } from "../types/ai";
import { type GlobeControl, speechLocale, wakeCommand } from "../engine/bruno";
import type { HandTracker } from "../engine/handTracker";

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onresult: (ev: {
    resultIndex: number;
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onerror: (ev: { error: string }) => void;
  onend: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Rec;
  webkitSpeechRecognition?: new () => Rec;
};

export type AlertTone = {
  key: string;
  level: "Simulation" | "Critical" | "Warning";
  en: string;
  te: string;
  hi: string;
};

export function useBrunoVoice(
  open: boolean,
  language: SupportedLanguage,
  busy: boolean,
  alert: AlertTone | null,
  submit: (text: string) => void,
  notice: (text: string | null) => void,
) {
  const [mic, setMic] = useState<"off" | "once" | "wake">("off");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [readReplies, setReadReplies] = useState(false);
  const [announce, setAnnounce] = useState(false);
  const [armed, setArmed] = useState(false);
  const latest = useRef(submit);
  latest.current = submit;
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const allowed = useRef(false);
  allowed.current = open && readReplies;
  const seen = useRef(new Set<string>());
  const recognition = useRef<Rec | null>(null);
  const wakeUntil = useRef(0);
  const voice = window as SpeechWindow;
  function stopSpeaking() {
    if (utterance.current) {
      utterance.current = null;
      window.speechSynthesis?.cancel();
    }
    setSpeaking(false);
  }
  function stopMic() {
    const rec = recognition.current;
    recognition.current = null;
    rec?.abort();
    setListening(false);
    setMic("off");
    wakeUntil.current = 0;
    setArmed(false);
  }
  function speak(text: string, alarm = false) {
    if ((!alarm && !allowed.current) || document.hidden) return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      notice("Speech output is unavailable in this browser.");
      return;
    }
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(
      text.replace(/\*\*|`/g, "").slice(0, 800),
    );
    u.lang = speechLocale[language];
    utterance.current = u;
    u.onend = u.onerror = () => {
      if (utterance.current === u) {
        utterance.current = null;
        setSpeaking(false);
      }
    };
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  }
  function toggle(next: "once" | "wake") {
    stopSpeaking();
    if (mic === next) {
      stopMic();
      return;
    }
    if (!voice.SpeechRecognition && !voice.webkitSpeechRecognition) {
      notice("Voice recognition unavailable. Use the chat box instead.");
      return;
    }
    notice(null);
    stopMic();
    setReadReplies(true);
    setMic(next);
  }
  useEffect(() => {
    if (!open) {
      stopMic();
      stopSpeaking();
    }
  }, [open]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) {
        stopMic();
        stopSpeaking();
      }
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      stopSpeaking();
    };
  }, []);
  useEffect(() => {
    if (!armed) return;
    const timeout = setTimeout(() => {
      wakeUntil.current = 0;
      setArmed(false);
    }, 7000);
    return () => clearTimeout(timeout);
  }, [armed]);
  useEffect(() => {
    if (!open || mic === "off" || busy || speaking || document.hidden) return;
    const Recognition =
      voice.SpeechRecognition || voice.webkitSpeechRecognition;
    if (!Recognition) return;
    let ended = false;
    let timer: number | undefined;
    function start() {
      if (ended || !Recognition) return;
      const rec = new Recognition();
      recognition.current = rec;
      rec.lang = speechLocale[language];
      rec.continuous = mic === "wake";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      const live = () => !ended && recognition.current === rec;
      rec.onresult = (ev) => {
        if (!live() || utterance.current) return;
        const raw = ev.results[ev.resultIndex ?? 0]?.[0]?.transcript?.trim();
        if (!raw) return;
        let phrase = raw;
        if (mic === "wake") {
          const cmd = wakeCommand(raw);
          if (cmd === null && Date.now() > wakeUntil.current) return;
          if (cmd === "") {
            wakeUntil.current = Date.now() + 7000;
            setArmed(true);
            return;
          }
          phrase = cmd ?? raw;
        }
        wakeUntil.current = 0;
        setArmed(false);
        if (mic === "once") stopMic();
        latest.current(phrase);
      };
      rec.onerror = (e) => {
        if (!live() || (mic === "wake" && e.error === "no-speech")) return;
        notice(
          "Voice input stopped (" +
            e.error +
            "). Check microphone access or use text.",
        );
        stopMic();
      };
      rec.onend = () => {
        if (!live()) return;
        recognition.current = null;
        setListening(false);
        if (mic === "wake") timer = window.setTimeout(start, 500);
        else setMic("off");
      };
      try {
        rec.start();
        setListening(true);
      } catch {
        notice("Microphone unavailable. Use text or try again.");
        stopMic();
      }
    }
    start();
    return () => {
      ended = true;
      clearTimeout(timer);
      recognition.current?.abort();
      recognition.current = null;
      setListening(false);
    };
  }, [mic, language, open, busy, speaking]);
  useEffect(() => {
    if (!alert || !announce || document.hidden || seen.current.has(alert.key))
      return;
    seen.current.add(alert.key);
    speak(alert[language], true);
  }, [alert?.key, announce, language]);
  return {
    mic,
    listening,
    speaking,
    armed,
    readReplies,
    announce,
    toggle,
    stopSpeaking,
    speak,
    toggleReply: () => {
      if (readReplies) stopSpeaking();
      setReadReplies(!readReplies);
    },
    toggleAlerts: () => {
      if (announce) stopSpeaking();
      setAnnounce(!announce);
    },
  };
}

export function useHands(
  open: boolean,
  controls: GlobeControl,
  notice: (s: string | null) => void,
) {
  const [enabled, set] = useState(false);
  const [status, setStatus] = useState("Starting camera…");
  const [cursor, setCursor] = useState<{
    x: number;
    y: number;
    progress: number;
  } | null>(null);
  const latest = useRef(controls);
  latest.current = controls;
  useEffect(() => {
    if (!open || !controls.available) {
      set(false);
      return;
    }
    if (!enabled) return;
    let tracker: HandTracker | undefined;
    let ended = false;
    let hold: { x: number; y: number; start: number; done: boolean } | null =
      null;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    const off = () => {
      tracker?.stop();
      set(false);
    };
    const hide = () => {
      if (document.hidden) off();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") off();
    };
    const fail = () => {
      if (!ended) {
        off();
        notice(
          "Camera or tracking unavailable. Check site permissions and use HTTPS or localhost.",
        );
      }
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("keydown", key);
    setStatus("Starting camera…");
    void import("../engine/handTracker")
      .then(async ({ HandTracker }) => {
        if (ended) return;
        tracker = new HandTracker(video, {
          onRotate: (a, b) => latest.current.move(a, b, 1),
          onZoom: (z) => latest.current.move(0, 0, z),
          onFailure: fail,
          onStatus: ({ mode, hands }) =>
            setStatus(
              mode === "spin"
                ? "Rotating"
                : mode === "zoom"
                  ? "Zooming"
                  : hands
                    ? "Point or pinch"
                    : "Show a hand",
            ),
          onPoint: (p) => {
            if (!p) {
              hold = null;
              setCursor(null);
              return;
            }
            const x = p.x * window.innerWidth,
              y = p.y * window.innerHeight,
              now = performance.now();
            if (!hold || Math.hypot(x - hold.x, y - hold.y) > 22)
              hold = { x, y, start: now, done: false };
            const progress = Math.min(1, (now - hold.start) / 950);
            setCursor({ x: hold.x, y: hold.y, progress });
            if (progress === 1 && !hold.done) {
              hold.done = true;
              setStatus(
                latest.current.pick(hold.x, hold.y)
                  ? "Satellite pinned"
                  : "No satellite here",
              );
            }
          },
        });
        await tracker.start();
        if (!ended) setStatus("Pinch to rotate");
      })
      .catch(fail);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("keydown", key);
      tracker?.stop();
      setCursor(null);
    };
  }, [enabled, open, controls.available]);
  return {
    enabled,
    status,
    cursor,
    toggle: () => {
      notice(null);
      set(!enabled);
    },
  };
}
