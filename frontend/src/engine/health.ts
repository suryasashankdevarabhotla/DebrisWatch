import type {
  HealthFeedEvaluationResult,
  HealthSeverity,
  SpacecraftHealthAlert,
  TelemetryRecordInput,
} from "../types/api";

function exceedanceMargin(
  value: number,
  pmin: number | null | undefined,
  pmax: number | null | undefined
): { outOfRange: boolean; exceedance: number; problem: string } {
  if (pmin !== null && pmin !== undefined && value < pmin) {
    const span = pmax !== null && pmax !== undefined && pmax > pmin ? Math.abs(pmax - pmin) : Math.max(Math.abs(pmin), 1);
    return {
      outOfRange: true,
      exceedance: (pmin - value) / Math.max(span, 1e-6),
      problem: `Below permitted minimum (${value} < ${pmin})`,
    };
  }
  if (pmax !== null && pmax !== undefined && value > pmax) {
    const span = pmin !== null && pmin !== undefined && pmax > pmin ? Math.abs(pmax - pmin) : Math.max(Math.abs(pmax), 1);
    return {
      outOfRange: true,
      exceedance: (value - pmax) / Math.max(span, 1e-6),
      problem: `Exceeds permitted maximum (${value} > ${pmax})`,
    };
  }
  return { outOfRange: false, exceedance: 0, problem: "Within limits" };
}

function formatPermittedRange(
  pmin: number | null | undefined,
  pmax: number | null | undefined,
  unit: string
): string {
  if (pmin !== null && pmin !== undefined && pmax !== null && pmax !== undefined) {
    return `${pmin} to ${pmax} ${unit}`;
  }
  if (pmin !== null && pmin !== undefined) return `>= ${pmin} ${unit}`;
  if (pmax !== null && pmax !== undefined) return `<= ${pmax} ${unit}`;
  return `Unbounded (${unit})`;
}

/**
 * Deterministic client-side mirror of backend health telemetry evaluation for offline & test mode.
 * Never infers "healthy" from a disconnected or empty stream.
 */
export function evaluateHealthTelemetryLocal(
  records: TelemetryRecordInput[],
  evaluationUtcIso: string,
  feedConnected: boolean
): HealthFeedEvaluationResult {
  if (!feedConnected) {
    return {
      feed_status: "DISCONNECTED",
      active_alerts: [],
      expired_count: 0,
      deduplicated_count: 0,
      status_message: "Health data unavailable (operator telemetry feed disconnected).",
    };
  }

  if (records.length === 0) {
    return {
      feed_status: "EMPTY",
      active_alerts: [],
      expired_count: 0,
      deduplicated_count: 0,
      status_message: "Health data unavailable (no operator telemetry measurements supplied).",
    };
  }

  const evalMs = Date.parse(evaluationUtcIso);
  const sorted = [...records].sort((a, b) => Date.parse(a.observation_utc) - Date.parse(b.observation_utc));
  const activeByKey = new Map<string, { alert: SpacecraftHealthAlert; exceedance: number }>();
  let expiredCount = 0;
  let deduplicatedCount = 0;

  for (const rec of sorted) {
    const obsMs = Date.parse(rec.observation_utc);
    const expMs = Date.parse(rec.expires_utc);
    if (!Number.isFinite(obsMs) || !Number.isFinite(expMs) || evalMs < obsMs || evalMs >= expMs) {
      expiredCount += 1;
      continue;
    }

    const { outOfRange, exceedance, problem } = exceedanceMargin(
      rec.measured_value,
      rec.permitted_min,
      rec.permitted_max
    );
    if (!outOfRange) continue;

    const severity: HealthSeverity = exceedance >= 0.25 ? "RED" : "AMBER";
    const normParam = rec.parameter_name.trim().toLowerCase();
    const key = `${rec.object_id}::${normParam}`;
    const causeClean = rec.operator_cause?.trim() || "";
    const causeDisplay = causeClean ? causeClean : "Cause under investigation";

    const existing = activeByKey.get(key);
    let updateStatus: "NEW" | "MATERIAL_WORSENED" = "NEW";
    if (existing) {
      const escalated = severity === "RED" && existing.alert.severity === "AMBER";
      const worsened = escalated || exceedance >= existing.exceedance + 0.1;
      if (!worsened) {
        deduplicatedCount += 1;
        continue;
      }
      updateStatus = "MATERIAL_WORSENED";
    }

    const obsCompact = new Date(obsMs).toISOString().replace(/[-:]/g, "").replace(".000Z", "Z");
    const alert: SpacecraftHealthAlert = {
      health_alert_id: `health-${rec.object_id}-${normParam.replace(/\s+/g, "-")}-${obsCompact}`,
      object_id: rec.object_id,
      norad_id: rec.norad_id ?? null,
      satellite_name: rec.satellite_name,
      parameter_name: rec.parameter_name,
      problem: `${rec.parameter_name}: ${problem}`,
      measured_value: rec.measured_value,
      unit: rec.unit,
      permitted_min: rec.permitted_min ?? null,
      permitted_max: rec.permitted_max ?? null,
      permitted_range_label: formatPermittedRange(rec.permitted_min, rec.permitted_max, rec.unit),
      severity,
      observation_utc: new Date(obsMs).toISOString().replace(".000Z", "Z"),
      expires_utc: new Date(expMs).toISOString().replace(".000Z", "Z"),
      source: rec.source,
      operator_cause: causeClean || null,
      cause_display: causeDisplay,
      update_status: updateStatus,
      is_test_simulated: rec.is_test_simulated ?? true,
    };
    activeByKey.set(key, { alert, exceedance });
  }

  const activeAlerts = Array.from(activeByKey.values()).map((x) => x.alert);
  const statusMessage =
    activeAlerts.length > 0
      ? `${activeAlerts.length} active test/operator health alert(s)`
      : expiredCount > 0
        ? "Telemetry coverage expired — updated screening and telemetry data needed."
        : "Test telemetry connected; 0 active anomalies (not a confirmed healthy status for unmonitored fleet objects).";

  return {
    feed_status: "CONNECTED_TEST",
    active_alerts: activeAlerts,
    expired_count: expiredCount,
    deduplicated_count: deduplicatedCount,
    status_message: statusMessage,
  };
}
