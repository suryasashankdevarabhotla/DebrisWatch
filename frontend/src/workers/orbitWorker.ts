import {
  buildLoadedPropagator,
  computeOrbitRingEcef,
  evaluateScenarioFrame,
  type LoadedScenarioPropagator,
} from "./orbitLogic";
import type { CatalogObject, TrajectoryPoint } from "../types/api";

type WorkerInMessage =
  | {
      type: "SET_SCENARIO";
      scenarioId: string;
      windowStartUtc: string;
      objects: CatalogObject[];
      trajectories: Record<string, TrajectoryPoint[]>;
    }
  | { type: "EVALUATE_FRAME"; requestId: number; tOffsetS: number }
  | { type: "COMPUTE_ORBIT_RING"; requestId: number; objectId: string; centerOffsetS: number };

let activeScenario: LoadedScenarioPropagator | null = null;

self.addEventListener("message", (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === "SET_SCENARIO") {
    activeScenario = buildLoadedPropagator(
      msg.scenarioId,
      msg.windowStartUtc,
      msg.objects,
      msg.trajectories
    );
    const snapshot = evaluateScenarioFrame(activeScenario, 0);
    self.postMessage({ type: "SCENARIO_READY", scenarioId: msg.scenarioId, initialFrame: snapshot });
    return;
  }

  if (msg.type === "EVALUATE_FRAME" && activeScenario) {
    const snapshot = evaluateScenarioFrame(activeScenario, msg.tOffsetS);
    self.postMessage({ type: "FRAME_STATE", requestId: msg.requestId, snapshot });
    return;
  }

  if (msg.type === "COMPUTE_ORBIT_RING" && activeScenario) {
    const points = computeOrbitRingEcef(activeScenario, msg.objectId, msg.centerOffsetS);
    self.postMessage({
      type: "ORBIT_RING",
      requestId: msg.requestId,
      objectId: msg.objectId,
      points,
    });
  }
});
