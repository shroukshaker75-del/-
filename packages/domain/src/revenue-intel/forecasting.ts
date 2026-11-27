// Feature 78: Revenue forecasting — conservative / expected / optimistic ranges
// from a trailing series via linear trend + residual volatility. Deterministic.

export interface ForecastPoint {
  key: string;
  amount: number;
}

export interface ForecastRange {
  horizon: number;
  conservative: number;
  expected: number;
  optimistic: number;
  /** 0..1 — tighter when the trend fits cleanly. */
  confidence: number;
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function linearTrend(values: number[]): { slope: number; intercept: number; fitted: number[] } {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] ?? 0, fitted: [...values] };
  const x = values.map((_, i) => i);
  const xMean = mean(x);
  const yMean = mean(values);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (x[i] - xMean) * (values[i] - yMean);
    den += (x[i] - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  return { slope, intercept, fitted: x.map((xv) => intercept + slope * xv) };
}

export function stddev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export function forecastRanges(values: number[], horizon = 1): ForecastRange {
  if (values.length === 0) {
    return { horizon, conservative: 0, expected: 0, optimistic: 0, confidence: 0 };
  }
  if (values.length === 1) {
    const v = values[0];
    return { horizon, conservative: v, expected: v, optimistic: v, confidence: 0.3 };
  }
  const { slope, fitted } = linearTrend(values);
  const last = values[values.length - 1];
  const expected = Math.max(0, last + slope * horizon);
  // Residual spread captures real volatility; sanity cap so the band is sane.
  const residuals = values.map((v, i) => v - fitted[i]);
  const volatility = stddev(residuals);
  const spread = Math.max(volatility, Math.abs(last) * 0.1);
  return {
    horizon,
    conservative: Math.max(0, expected - spread * horizon),
    expected: round2(expected),
    optimistic: round2(expected + spread * horizon),
    confidence: round2(volatility === 0 ? 1 : clamp(spread / expected, 0.05, 1)),
  };
}

/** Given month/period rows, project the next bucket. */
export function nextPeriodForecast(points: ForecastPoint[], horizon = 1): ForecastRange {
  return forecastRanges(points.map((p) => p.amount), horizon);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}