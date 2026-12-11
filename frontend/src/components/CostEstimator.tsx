import { useId, useState } from "react";
import { calculateHypotheticalLoss } from "../engine/cost";

interface CostEstimatorProps {
  reportedDamage?: string | null;
  reportedDamageSource?: string | null;
}

export function CostEstimator({ reportedDamage, reportedDamageSource }: CostEstimatorProps) {
  const [replacementValue, setReplacementValue] = useState("10000");
  const [assumedLossPct, setAssumedLossPct] = useState("20");
  const [downtimeHours, setDowntimeHours] = useState("3");
  const [serviceLossPerHour, setServiceLossPerHour] = useState("100");
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const rvId = useId();
  const pctId = useId();
  const dtId = useId();
  const rateId = useId();

  const res = calculateHypotheticalLoss({
    replacementValueInr: replacementValue,
    assumedLossPct,
    downtimeHours,
    serviceLossPerHourInr: serviceLossPerHour,
  });

  const markTouched = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  return (
    <section className="detail-section" aria-label="Damage Report and Hypothetical Cost">
      <h3>Reported Damage &amp; Scenario Cost</h3>
      <div className="damage-report-box">
        {reportedDamage ? (
          <p>
            <strong>Operator-reported damage:</strong> {reportedDamage}{" "}
            {reportedDamageSource && <span className="panel-sub">(Source: {reportedDamageSource})</span>}
          </p>
        ) : (
          <p className="unknown-damage-note">
            <strong>Actual damage unknown</strong> — a close-approach forecast alone cannot verify physical damage or loss.
          </p>
        )}
      </div>

      <details className="cost-calculator-disclosure">
        <summary>Estimate a hypothetical loss</summary>
        <div className="cost-form">
          <p className="panel-sub">
            Manual sensitivity calculator only. Values are hypothetical inputs and never inferred automatically from miss distance or speed.
          </p>

          <div className="cost-input-grid">
            <div className="cost-field">
              <label htmlFor={rvId}>Replacement value (INR)</label>
              <input
                id={rvId}
                type="number"
                min={0}
                step="any"
                value={replacementValue}
                onChange={(e) => setReplacementValue(e.target.value)}
                onBlur={() => markTouched("rv")}
                aria-invalid={Boolean(res.errors.replacementValueInr)}
                data-error={res.errors.replacementValueInr ? `${rvId}-err` : undefined}
              />
              {res.errors.replacementValueInr && (touched.rv || Number(replacementValue) < 0) && (
                <div id={`${rvId}-err`} className="field-error" role="alert">
                  <span aria-hidden="true">✕</span> {res.errors.replacementValueInr}
                </div>
              )}
            </div>

            <div className="cost-field">
              <label htmlFor={pctId}>Assumed physical loss (%)</label>
              <input
                id={pctId}
                type="number"
                min={0}
                max={100}
                step="any"
                value={assumedLossPct}
                onChange={(e) => setAssumedLossPct(e.target.value)}
                onBlur={() => markTouched("pct")}
                aria-invalid={Boolean(res.errors.assumedLossPct)}
              />
              {res.errors.assumedLossPct &&
                (touched.pct || Number(assumedLossPct) < 0 || Number(assumedLossPct) > 100) && (
                  <div className="field-error" role="alert">
                    <span aria-hidden="true">✕</span> {res.errors.assumedLossPct}
                  </div>
                )}
            </div>

            <div className="cost-field">
              <label htmlFor={dtId}>Downtime (hours)</label>
              <input
                id={dtId}
                type="number"
                min={0}
                step="any"
                value={downtimeHours}
                onChange={(e) => setDowntimeHours(e.target.value)}
                onBlur={() => markTouched("dt")}
                aria-invalid={Boolean(res.errors.downtimeHours)}
              />
              {res.errors.downtimeHours && (touched.dt || Number(downtimeHours) < 0) && (
                <div className="field-error" role="alert">
                  <span aria-hidden="true">✕</span> {res.errors.downtimeHours}
                </div>
              )}
            </div>

            <div className="cost-field">
              <label htmlFor={rateId}>Service loss per hour (INR)</label>
              <input
                id={rateId}
                type="number"
                min={0}
                step="any"
                value={serviceLossPerHour}
                onChange={(e) => setServiceLossPerHour(e.target.value)}
                onBlur={() => markTouched("rate")}
                aria-invalid={Boolean(res.errors.serviceLossPerHourInr)}
              />
              {res.errors.serviceLossPerHourInr && (touched.rate || Number(serviceLossPerHour) < 0) && (
                <div className="field-error" role="alert">
                  <span aria-hidden="true">✕</span> {res.errors.serviceLossPerHourInr}
                </div>
              )}
            </div>
          </div>

          <div className="cost-result-box" role="status">
            {res.valid && res.estimatedLossInr !== null ? (
              <>
                <div className="cost-total">
                  Estimated scenario loss:{" "}
                  <strong>₹{res.estimatedLossInr.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong>
                </div>
                <p className="panel-sub">{res.assumptionsText}</p>
              </>
            ) : (
              <p className="panel-sub">{res.assumptionsText}</p>
            )}
          </div>
        </div>
      </details>
    </section>
  );
}
