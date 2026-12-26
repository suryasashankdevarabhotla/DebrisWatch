import { apiUrl } from "../engine/apiConfig";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  assess,
  attachHistory,
  demo,
  eventKey,
  urgentApproaches,
  validAt,
  type HealthData,
  type History,
  type Report,
  type Case,
} from "../engine/incidents";
import { readWorld, type Snapshot, type WorldEvent } from "../engine/world";
import { IncidentPanel, type Incident } from "./IncidentPanel";

const faults: Record<string, NonNullable<Incident["system"]>> = {
  telemetry: {
    title: "Telemetry feed unavailable",
    explanation:
      "The configured health feed stopped responding or failed validation. New health issues may be missed.",
    next: "Check the backend and the operator feed file, timestamps and JSON format. The dashboard retries automatically.",
  },
  catalog: {
    title: "Satellite catalogue unavailable",
    explanation:
      "The dashboard could not load the orbit catalogue or its saved copy.",
    next: "Check the backend and the bundled catalogue file, then reload the dashboard.",
  },
  events: {
    title: "Encounter feed unavailable",
    explanation: "Neither the screening feed nor its saved copy could be read.",
    next: "Verify the screening service and snapshot files. Refresh before interpreting missing approaches.",
  },
  worker: {
    title: "Orbit predictions interrupted",
    explanation: "The local calculation worker could not update the globe.",
    next: "Reload the dashboard and check the worker assets. Avoid relying on frozen markers.",
  },
  webgl: {
    title: "3D rendering unavailable",
    explanation: "The browser could not initialise the globe.",
    next: "Use the 2D replay. Check WebGL support and hardware acceleration before retrying the globe.",
  },
  lab: {
    title: "Encounter simulation unavailable",
    explanation: "The selected scenario could not be loaded.",
    next: "Check the backend and the saved replay bundle. Retry the scenario before interpreting any results.",
  },
};
function useMonitor() {
  const [current, tick] = useState(Date.now);
  const [health, setHealth] = useState<Report[]>([]);
  const [connected, connect] = useState(false);
  const [test, setTest] = useState<Report | null>(null);
  const [events, setEvents] = useState<Snapshot<WorldEvent> | null>(null);
  const [problems, setProblems] = useState<Record<string, number>>({});
  const problem = useCallback((key: string, failed: boolean) => {
    setProblems((prev) => {
      if (Boolean(prev[key]) === failed) return prev;
      const next = { ...prev };
      if (failed) next[key] = Date.now();
      else delete next[key];
      return next;
    });
  }, []);
  // Keep sensitive report material out of browser storage.
  const [ack, setAck] = useState<Set<string>>(() => new Set());
  function dismiss(key: string) {
    setAck((old) => new Set([...old, key].slice(-250)));
  }
  function review(key: string) {
    setAck((old) => {
      const next = new Set(old);
      next.delete(key);
      return next;
    });
  }
  function simulate(mode: "fault" | "trend" = "fault") {
    const now = Date.now();
    tick(now);
    setTest(demo(mode, now));
  }
  useEffect(() => {
    const ac = new AbortController();
    const history: History = new Map();
    let timer: ReturnType<typeof setTimeout>,
      configured = false;
    async function refresh() {
      const client = new AbortController();
      const abort = () => client.abort();
      ac.signal.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(abort, 6500);
      try {
        const res = await fetch(apiUrl("/api/v1/world/health-reports"), {
          signal: client.signal,
          cache: "no-store",
        });
        if (res.status === 503) configured = true;
        if (!res.ok) throw Error();
        const data: HealthData = await res.json();
        if (!Array.isArray(data.reports) || typeof data.connected !== "boolean")
          throw Error();
        if (ac.signal.aborted) return;
        if (!data.connected && configured) throw Error();
        const now = Date.now();
        const rows = attachHistory(
          data.connected ? [...data.reports, ...(data.monitoring ?? [])] : [],
          history,
          now,
        );
        configured = data.connected;
        connect(data.connected);
        setHealth(rows);
        tick(now);
        problem("telemetry", false);
      } catch {
        if (!ac.signal.aborted) {
          connect(false);
          problem("telemetry", configured);
          history.clear();
        }
      } finally {
        clearTimeout(timeout);
        ac.signal.removeEventListener("abort", abort);
        if (!ac.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    async function loadEvents() {
      try {
        const data = await readWorld<WorldEvent>("events", ac.signal);
        if (!ac.signal.aborted) {
          setEvents((old) => (old?.captured === data.captured ? old : data));
          problem("events", false);
        }
      } catch {
        if (!ac.signal.aborted) problem("events", true);
      }
    }
    void refresh();
    void loadEvents();
    const loop = setInterval(() => tick(Date.now()), 1000);
    const poll = setInterval(loadEvents, 60000);
    const resume = () => tick(Date.now());
    document.addEventListener("visibilitychange", resume);
    return () => {
      ac.abort();
      clearInterval(loop);
      clearInterval(poll);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [problem]);
  const cases = useMemo(() => {
    const unique = new Map<string, Case>();
    for (const r of test ? [...health, test] : health) {
      if (!validAt(r, current)) continue;
      const item = assess(r, current);
      if (item) unique.set(item.key, item);
    }
    return [...unique.values()];
  }, [current, health, test]);
  const items = useMemo(() => {
    const all: Incident[] = cases.map((c) => ({
      health: c,
      key: c.key,
      priority: c.priority,
    }));
    for (const e of urgentApproaches(events, current))
      all.push({ key: eventKey(e), approach: e, priority: 2 });
    for (const [k, t] of Object.entries(problems))
      if (faults[k])
        all.push({ key: k + "-" + t, system: faults[k], priority: 4 });
    return all
      .filter((item) => !ack.has(item.key))
      .sort((a, b) => a.priority - b.priority);
  }, [cases, events, current, problems, ack]);
  return {
    items,
    events,
    current,
    connected,
    cases,
    ack,
    dismiss,
    review,
    simulate,
    problem,
  };
}
const Context = createContext<ReturnType<typeof useMonitor> | null>(null);
export function useIncidents() {
  const v = useContext(Context);
  if (!v) throw Error("Missing incident monitor");
  return v;
}
export function IncidentMonitor({ children }: { children: ReactNode }) {
  const state = useMonitor();
  return (
    <Context.Provider value={state}>
      {children}
      <IncidentPanel
        items={state.items}
        dismiss={state.dismiss}
        now={state.current}
        connected={state.connected}
      />
    </Context.Provider>
  );
}
