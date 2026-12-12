import { useState } from "react";

export function ImpactEstimate() {
  const [values, setValues] = useState(["", "", "", ""]);
  const [replacement, percent, hours, rate] = values.map(Number);
  const valid =
    values.every(
      (v) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0,
    ) && percent <= 100;
  return (
    <details className="impact-estimate">
      <summary>Estimate a hypothetical loss</summary>
      <p>
        Actual damage and recovery costs are unknown. Supply assumptions in INR
        to explore one damage scenario.
      </p>
      {[
        "Replacement value (₹)",
        "Assumed physical loss (%)",
        "Assumed downtime (hours)",
        "Service loss per hour (₹)",
      ].map((label, i) => (
        <label key={label}>
          {label}
          <input
            type="number"
            min="0"
            max={i === 1 ? 100 : undefined}
            value={values[i]}
            onChange={(e) =>
              setValues(values.map((v, j) => (i === j ? e.target.value : v)))
            }
          />
        </label>
      ))}
      {valid && (
        <output>
          Scenario loss:{" "}
          {new Intl.NumberFormat("en-IN", {
            style: "currency",
            currency: "INR",
            maximumFractionDigits: 0,
          }).format((replacement * percent) / 100 + hours * rate)}
        </output>
      )}
    </details>
  );
}
