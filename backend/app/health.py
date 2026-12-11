"""Operator spacecraft health telemetry evaluator with deduplication & coverage expiry."""

from __future__ import annotations

from datetime import datetime, timezone

from .schemas import (
    HealthFeedEvaluationResult,
    HealthSeverity,
    SpacecraftHealthAlert,
    TelemetryRecordInput,
)


def _parse_iso_utc(raw: str) -> datetime:
    dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    return dt.astimezone(timezone.utc)


def _exceedance_margin(
    value: float, pmin: float | None, pmax: float | None
) -> tuple[bool, float, str]:
    """Return (is_out_of_range, normalized_exceedance, problem_text)."""
    if pmin is not None and value < pmin:
        span = abs(pmax - pmin) if (pmax is not None and pmax > pmin) else max(abs(pmin), 1.0)
        return True, (pmin - value) / max(span, 1e-6), f"Below permitted minimum ({value} < {pmin})"
    if pmax is not None and value > pmax:
        span = abs(pmax - pmin) if (pmin is not None and pmax > pmin) else max(abs(pmax), 1.0)
        return True, (value - pmax) / max(span, 1e-6), f"Exceeds permitted maximum ({value} > {pmax})"
    return False, 0.0, "Within limits"


def _permitted_range_label(pmin: float | None, pmax: float | None, unit: str) -> str:
    if pmin is not None and pmax is not None:
        return f"{pmin:g} to {pmax:g} {unit}"
    if pmin is not None:
        return f">= {pmin:g} {unit}"
    if pmax is not None:
        return f"<= {pmax:g} {unit}"
    return f"Unbounded ({unit})"


def evaluate_health_telemetry(
    records: list[TelemetryRecordInput],
    evaluation_utc: datetime,
    feed_connected: bool = True,
) -> HealthFeedEvaluationResult:
    """Evaluate operator health records for out-of-range measurements, deduplication, and expiry.

    Rules:
    - If disconnected, returns feed_status='DISCONNECTED' and 'Health data unavailable' (never healthy).
    - Records with evaluation_utc > expires_utc are expired and omitted from active alerts.
    - Repeat records for the same (object_id, parameter_name) surface once unless the new reading
      materially worsens (>= 10% larger limit exceedance or severity escalation AMBER -> RED).
    - Operator cause is shown only if provided; otherwise 'Cause under investigation'.
    """
    if not feed_connected:
        return HealthFeedEvaluationResult(
            feed_status="DISCONNECTED",
            active_alerts=[],
            expired_count=0,
            deduplicated_count=0,
            status_message="Health data unavailable (operator telemetry feed disconnected).",
        )

    if not records:
        return HealthFeedEvaluationResult(
            feed_status="EMPTY",
            active_alerts=[],
            expired_count=0,
            deduplicated_count=0,
            status_message="Health data unavailable (no active operator telemetry stream connected).",
        )

    eval_dt = evaluation_utc.astimezone(timezone.utc)
    sorted_records = sorted(records, key=lambda r: _parse_iso_utc(r.observation_utc))

    active_by_key: dict[tuple[str, str], tuple[SpacecraftHealthAlert, float]] = {}
    expired_count = 0
    deduped_count = 0

    for rec in sorted_records:
        obs_dt = _parse_iso_utc(rec.observation_utc)
        exp_dt = _parse_iso_utc(rec.expires_utc)
        if eval_dt < obs_dt or eval_dt >= exp_dt:
            expired_count += 1
            continue

        out_of_range, exceedance, problem = _exceedance_margin(
            rec.measured_value, rec.permitted_min, rec.permitted_max
        )
        if not out_of_range:
            continue

        severity: HealthSeverity = "RED" if exceedance >= 0.25 else "AMBER"
        key = (rec.object_id, rec.parameter_name.strip().lower())
        range_label = _permitted_range_label(rec.permitted_min, rec.permitted_max, rec.unit)
        cause_clean = rec.operator_cause.strip() if rec.operator_cause else ""
        cause_display = cause_clean if cause_clean else "Cause under investigation"

        if key in active_by_key:
            prev_alert, prev_exc = active_by_key[key]
            worsened = (severity == "RED" and prev_alert.severity == "AMBER") or (
                exceedance >= prev_exc + 0.10
            )
            if not worsened:
                deduped_count += 1
                continue
            update_status = "MATERIAL_WORSENED"
        else:
            update_status = "NEW"

        alert = SpacecraftHealthAlert(
            health_alert_id=f"health-{rec.object_id}-{key[1].replace(' ', '-')}-{obs_dt.strftime('%Y%m%dT%H%M%SZ')}",
            object_id=rec.object_id,
            norad_id=rec.norad_id,
            satellite_name=rec.satellite_name,
            parameter_name=rec.parameter_name,
            problem=f"{rec.parameter_name}: {problem}",
            measured_value=rec.measured_value,
            unit=rec.unit,
            permitted_min=rec.permitted_min,
            permitted_max=rec.permitted_max,
            permitted_range_label=range_label,
            severity=severity,
            observation_utc=obs_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
            expires_utc=exp_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
            source=rec.source,
            operator_cause=cause_clean or None,
            cause_display=cause_display,
            update_status=update_status,
            is_test_simulated=rec.is_test_simulated,
        )
        active_by_key[key] = (alert, exceedance)

    active_list = [pair[0] for pair in active_by_key.values()]
    msg = (
        f"{len(active_list)} active operator health alert(s)"
        if active_list
        else (
            "Health telemetry coverage expired — updated screening and telemetry data needed."
            if expired_count > 0
            else "Test telemetry connected; 0 out-of-range measurements (not a guarantee of fleet health)."
        )
    )
    return HealthFeedEvaluationResult(
        feed_status="CONNECTED_TEST",
        active_alerts=active_list,
        expired_count=expired_count,
        deduplicated_count=deduped_count,
        status_message=msg,
    )
