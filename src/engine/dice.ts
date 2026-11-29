/**
 * Exact discrete probability distributions for dice expressions & convolutions.
 * Zero Monte-Carlo simulation — 100% deterministic.
 */

export type Dist = Record<number, number>;

export interface ParsedDice {
  dist: Dist;
  mean: number;
  min: number;
  max: number;
  valid: boolean;
  raw: string;
}

export function constDist(val: number): Dist {
  return { [Math.max(0, Math.round(val))]: 1 };
}

export function distStats(dist: Dist): { mean: number; min: number; max: number } {
  let mean = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const [kStr, p] of Object.entries(dist)) {
    if (p <= 0) continue;
    const k = Number(kStr);
    mean += k * p;
    if (k < min) min = k;
    if (k > max) max = k;
  }
  if (!Number.isFinite(min)) return { mean: 0, min: 0, max: 0 };
  return { mean, min, max };
}

export function normalizeDist(dist: Dist): Dist {
  let sum = 0;
  for (const p of Object.values(dist)) {
    if (p > 0) sum += p;
  }
  if (sum <= 0) return { 0: 1 };
  const out: Dist = {};
  for (const [k, p] of Object.entries(dist)) {
    if (p > 1e-15) out[Number(k)] = p / sum;
  }
  return out;
}

export function convolveDist(a: Dist, b: Dist, maxCap = 250): Dist {
  const out: Dist = {};
  const aEntries = Object.entries(a);
  const bEntries = Object.entries(b);
  for (let i = 0; i < aEntries.length; i++) {
    const ka = Number(aEntries[i][0]);
    const pa = aEntries[i][1];
    if (pa <= 1e-15) continue;
    for (let j = 0; j < bEntries.length; j++) {
      const kb = Number(bEntries[j][0]);
      const pb = bEntries[j][1];
      if (pb <= 1e-15) continue;
      const sum = Math.min(maxCap, ka + kb);
      out[sum] = (out[sum] ?? 0) + pa * pb;
    }
  }
  return out;
}

export function repeatDist(base: Dist, count: number, maxCap = 250): Dist {
  if (count <= 0) return { 0: 1 };
  if (count === 1) return { ...base };
  let result: Dist = { 0: 1 };
  let power: Dist = { ...base };
  let n = count;
  while (n > 0) {
    if (n & 1) {
      result = convolveDist(result, power, maxCap);
    }
    n >>= 1;
    if (n > 0) {
      power = convolveDist(power, power, maxCap);
    }
  }
  return result;
}

export function shiftDist(dist: Dist, delta: number, minVal = 0): Dist {
  const out: Dist = {};
  for (const [kStr, p] of Object.entries(dist)) {
    if (p <= 1e-15) continue;
    const k = Math.max(minVal, Number(kStr) + delta);
    out[k] = (out[k] ?? 0) + p;
  }
  return out;
}

/**
 * Exact distribution of Binomial(n, p) via DP.
 */
export function binomialDist(n: number, p: number, maxCap = 200): Float64Array {
  const limit = Math.min(n, maxCap);
  const dp = new Float64Array(limit + 1);
  dp[0] = 1;
  if (p <= 0 || n <= 0) return dp;
  if (p >= 1) {
    dp[0] = 0;
    dp[limit] = 1;
    return dp;
  }
  const q = 1 - p;
  for (let i = 1; i <= n; i++) {
    const top = Math.min(i, limit);
    // If capped at limit, mass at limit stays at limit when adding another success
    if (i > limit) {
      dp[limit] = dp[limit] + dp[limit - 1] * p;
      for (let k = limit - 1; k >= 1; k--) {
        dp[k] = dp[k] * q + dp[k - 1] * p;
      }
      dp[0] = dp[0] * q;
    } else {
      for (let k = top; k >= 1; k--) {
        dp[k] = dp[k] * q + dp[k - 1] * p;
      }
      dp[0] = dp[0] * q;
    }
  }
  return dp;
}

/**
 * Compound distribution: sum_{i=1..N} X_i where N ~ nDist and each X_i ~ singleDist.
 */
export function compoundDist(nDist: Dist, singleDist: Dist, maxCap = 200): Float64Array {
  let maxN = 0;
  for (const [kStr, p] of Object.entries(nDist)) {
    if (p > 1e-15) maxN = Math.max(maxN, Number(kStr));
  }
  const result = new Float64Array(maxCap + 1);
  if (maxN === 0) {
    result[0] = 1;
    return result;
  }

  // Convert singleDist to sparse pairs
  const singlePairs: Array<[number, number]> = [];
  for (const [kStr, p] of Object.entries(singleDist)) {
    if (p > 1e-15) singlePairs.push([Number(kStr), p]);
  }
  if (singlePairs.length === 0) {
    result[0] = 1;
    return result;
  }

  let cur = new Float64Array(maxCap + 1);
  cur[0] = 1;

  const p0 = nDist[0] ?? 0;
  if (p0 > 0) result[0] += p0;

  let curMaxIdx = 0;
  for (let step = 1; step <= maxN; step++) {
    const next = new Float64Array(maxCap + 1);
    let nextMaxIdx = 0;
    for (let i = 0; i <= curMaxIdx; i++) {
      const pi = cur[i];
      if (pi <= 1e-15) continue;
      for (let j = 0; j < singlePairs.length; j++) {
        const [val, pv] = singlePairs[j];
        const idx = Math.min(maxCap, i + val);
        next[idx] += pi * pv;
        if (idx > nextMaxIdx) nextMaxIdx = idx;
      }
    }
    cur = next;
    curMaxIdx = nextMaxIdx;

    const pn = nDist[step] ?? 0;
    if (pn > 1e-15) {
      for (let i = 0; i <= curMaxIdx; i++) {
        if (cur[i] > 1e-15) result[i] += pn * cur[i];
      }
    }
  }

  return result;
}

/**
 * Parses 40k dice expressions like "4", "D3", "D6", "2D6", "D6+1", "2D3+2", "D3+3".
 */
export function parseDiceExpr(rawInput: string | number): ParsedDice {
  if (typeof rawInput === 'number') {
    const v = Math.max(0, Math.round(rawInput));
    const dist = constDist(v);
    return { dist, mean: v, min: v, max: v, valid: true, raw: String(rawInput) };
  }
  const raw = String(rawInput ?? '').trim();
  const clean = raw.toUpperCase().replace(/\s+/g, '');
  if (!clean || clean === '-' || clean === 'N/A') {
    return { dist: { 0: 1 }, mean: 0, min: 0, max: 0, valid: false, raw };
  }

  // Plain integer
  if (/^\d+$/.test(clean)) {
    const v = Number(clean);
    return { dist: constDist(v), mean: v, min: v, max: v, valid: true, raw };
  }

  // Dice expression: optional count, D(sides), optional +flat or -flat
  const match = clean.match(/^(\d*)D(\d+)([+-]\d+)?$/);
  if (!match) {
    return { dist: { 0: 1 }, mean: 0, min: 0, max: 0, valid: false, raw };
  }

  const numDice = match[1] ? Number(match[1]) : 1;
  const sides = Number(match[2]);
  const bonus = match[3] ? Number(match[3]) : 0;

  if (numDice <= 0 || sides <= 0 || numDice > 30 || sides > 20) {
    return { dist: { 0: 1 }, mean: 0, min: 0, max: 0, valid: false, raw };
  }

  const singleDie: Dist = {};
  for (let f = 1; f <= sides; f++) {
    singleDie[f] = 1 / sides;
  }

  const rolled = repeatDist(singleDie, numDice, 250);
  const shifted = bonus !== 0 ? shiftDist(rolled, bonus, 0) : rolled;
  const stats = distStats(shifted);

  return {
    dist: shifted,
    mean: stats.mean,
    min: stats.min,
    max: stats.max,
    valid: true,
    raw,
  };
}
