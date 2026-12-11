export interface HypotheticalLossInputs {
  replacementValueInr: string;
  assumedLossPct: string;
  downtimeHours: string;
  serviceLossPerHourInr: string;
}

export interface HypotheticalLossResult {
  valid: boolean;
  errors: Partial<Record<keyof HypotheticalLossInputs, string>>;
  estimatedLossInr: number | null;
  physicalComponentInr: number | null;
  downtimeComponentInr: number | null;
  assumptionsText: string;
}

function parseNonNeg(raw: string, label: string, maxVal?: number): { val: number | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { val: null, error: `Enter a value >= 0 for ${label}.` };
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    return { val: null, error: `${label} must be a valid number.` };
  }
  if (n < 0) {
    return { val: null, error: `${label} cannot be negative.` };
  }
  if (maxVal !== undefined && n > maxVal) {
    return { val: null, error: `${label} must be between 0 and ${maxVal}.` };
  }
  return { val: n };
}

/**
 * Hypothetical financial loss estimator (Section 7):
 *   Estimated scenario loss =
 *     (replacement value * assumed loss percentage / 100) + (downtime hours * service loss per hour)
 * Never auto-estimates a rupee amount from miss distance or relative speed.
 */
export function calculateHypotheticalLoss(inputs: HypotheticalLossInputs): HypotheticalLossResult {
  const errors: Partial<Record<keyof HypotheticalLossInputs, string>> = {};
  const rv = parseNonNeg(inputs.replacementValueInr, "Replacement value (INR)");
  const pct = parseNonNeg(inputs.assumedLossPct, "Assumed loss percentage", 100);
  const dt = parseNonNeg(inputs.downtimeHours, "Downtime hours");
  const rate = parseNonNeg(inputs.serviceLossPerHourInr, "Service loss per hour (INR)");

  if (rv.error) errors.replacementValueInr = rv.error;
  if (pct.error) errors.assumedLossPct = pct.error;
  if (dt.error) errors.downtimeHours = dt.error;
  if (rate.error) errors.serviceLossPerHourInr = rate.error;

  if (
    rv.val === null ||
    pct.val === null ||
    dt.val === null ||
    rate.val === null ||
    Object.keys(errors).length > 0
  ) {
    return {
      valid: false,
      errors,
      estimatedLossInr: null,
      physicalComponentInr: null,
      downtimeComponentInr: null,
      assumptionsText: "Enter valid non-negative assumptions (loss % between 0 and 100) to compute an estimate.",
    };
  }

  const physicalComponentInr = (rv.val * pct.val) / 100;
  const downtimeComponentInr = dt.val * rate.val;
  const estimatedLossInr = physicalComponentInr + downtimeComponentInr;

  const fmtInr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return {
    valid: true,
    errors: {},
    estimatedLossInr,
    physicalComponentInr,
    downtimeComponentInr,
    assumptionsText: `Assumptions: ${fmtInr(rv.val)} replacement × ${pct.val}% loss (${fmtInr(physicalComponentInr)}) + ${dt.val} h downtime × ${fmtInr(rate.val)}/h (${fmtInr(downtimeComponentInr)}) = ${fmtInr(estimatedLossInr)}.`,
  };
}
