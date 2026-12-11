import {
  buildLoadedPropagator,
  computeOrbitRingEcef,
  evaluateScenarioFrame,
  type LoadedScenarioPropagator,
} from "../workers/orbitLogic";
import type { ScenarioSimulationResult, WorkerFrameSnapshot } from "../types/api";

/**
 * Manages off-thread SGP4 & trajectory state evaluation via a Vite Web Worker,
 * with seamless synchronous fallback in test / non-worker runtimes.
 */
export class OrbitWorkerClient {
  private worker: Worker | null = null;
  private fallbackLoaded: LoadedScenarioPropagator | null = null;
  private reqCounter = 0;
  private frameHandlers = new Map<number, (snap: WorkerFrameSnapshot) => void>();
  private ringHandlers = new Map<number, (pts: Array<[number, number, number]>) => void>();

  constructor() {
    if (typeof Worker !== "undefined") {
      try {
        this.worker = new Worker(new URL("../workers/orbitWorker.ts", import.meta.url), {
          type: "module",
        });
        this.worker.addEventListener("message", (event: MessageEvent) => {
          const data = event.data;
          if (data?.type === "FRAME_STATE") {
            const cb = this.frameHandlers.get(data.requestId);
            if (cb) {
              this.frameHandlers.delete(data.requestId);
              cb(data.snapshot);
            }
          } else if (data?.type === "ORBIT_RING") {
            const cb = this.ringHandlers.get(data.requestId);
            if (cb) {
              this.ringHandlers.delete(data.requestId);
              cb(data.points);
            }
          }
        });
      } catch {
        this.worker = null;
      }
    }
  }

  public setScenario(scenario: ScenarioSimulationResult): void {
    // Always maintain fallback state cleanly for instantaneous queries / unit tests
    this.fallbackLoaded = buildLoadedPropagator(
      scenario.scenario_id,
      scenario.window_start_utc,
      scenario.objects,
      scenario.trajectories
    );
    if (this.worker) {
      this.worker.postMessage({
        type: "SET_SCENARIO",
        scenarioId: scenario.scenario_id,
        windowStartUtc: scenario.window_start_utc,
        objects: scenario.objects,
        trajectories: scenario.trajectories,
      });
    }
  }

  public evaluateFrame(tOffsetS: number): Promise<WorkerFrameSnapshot> {
    if (!this.fallbackLoaded) {
      return Promise.resolve({
        tOffsetS,
        utc: "",
        plottedCount: 0,
        catalogCount: 0,
        failedCount: 0,
        states: {},
      });
    }
    if (!this.worker) {
      return Promise.resolve(evaluateScenarioFrame(this.fallbackLoaded, tOffsetS));
    }
    const requestId = ++this.reqCounter;
    return new Promise((resolve) => {
      this.frameHandlers.set(requestId, resolve);
      this.worker!.postMessage({ type: "EVALUATE_FRAME", requestId, tOffsetS });
    });
  }

  public computeOrbitRing(objectId: string, centerOffsetS: number): Promise<Array<[number, number, number]>> {
    if (!this.fallbackLoaded) return Promise.resolve([]);
    if (!this.worker) {
      return Promise.resolve(computeOrbitRingEcef(this.fallbackLoaded, objectId, centerOffsetS));
    }
    const requestId = ++this.reqCounter;
    return new Promise((resolve) => {
      this.ringHandlers.set(requestId, resolve);
      this.worker!.postMessage({
        type: "COMPUTE_ORBIT_RING",
        requestId,
        objectId,
        centerOffsetS,
      });
    });
  }

  public dispose(): void {
    this.frameHandlers.clear();
    this.ringHandlers.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
