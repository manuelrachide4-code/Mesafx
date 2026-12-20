import { BollingerPoint, Candle, MACDResult } from '../types/forex';

export function calcSMA(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return result;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = sum / period;
    }
  }
  return result;
}

export function calcEMA(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return result;

  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    seedSum += values[i];
  }
  const k = 2 / (period + 1);
  let prev = seedSum / period;
  result[period - 1] = prev;

  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function calcRSI(closes: number[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

export function calcBollinger(
  closes: number[],
  period = 20,
  stdDevMult = 2.0
): BollingerPoint[] {
  const result: BollingerPoint[] = closes.map(() => ({
    upper: null,
    middle: null,
    lower: null,
  }));
  if (period <= 1 || closes.length < period) return result;

  for (let i = period - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += closes[j];
    }
    const mean = sum / period;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sqSum += d * d;
    }
    const sd = Math.sqrt(sqSum / period);
    result[i] = {
      upper: mean + sd * stdDevMult,
      middle: mean,
      lower: mean - sd * stdDevMult,
    };
  }
  return result;
}

export function calcMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MACDResult {
  const fast = calcEMA(closes, fastPeriod);
  const slow = calcEMA(closes, slowPeriod);
  const macd: (number | null)[] = new Array(closes.length).fill(null);

  const validMacdValues: number[] = [];
  const validIndices: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    const f = fast[i];
    const s = slow[i];
    if (f !== null && s !== null) {
      const val = f - s;
      macd[i] = val;
      validMacdValues.push(val);
      validIndices.push(i);
    }
  }

  const signalRaw = calcEMA(validMacdValues, signalPeriod);
  const signal: (number | null)[] = new Array(closes.length).fill(null);
  const histogram: (number | null)[] = new Array(closes.length).fill(null);

  for (let k = 0; k < validIndices.length; k++) {
    const idx = validIndices[k];
    const sig = signalRaw[k];
    if (sig !== null && macd[idx] !== null) {
      signal[idx] = sig;
      histogram[idx] = (macd[idx] as number) - sig;
    }
  }

  return { macd, signal, histogram };
}

export function calcATR(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (period <= 0 || candles.length <= period) return result;

  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - prevClose),
      Math.abs(candles[i].low - prevClose)
    );
    trs.push(tr);
  }

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += trs[i];
  }
  let atr = sum / period;
  result[period - 1] = atr;

  for (let i = period; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    result[i] = atr;
  }
  return result;
}

export function calcADX(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (period <= 1 || candles.length < period * 2) return result;

  const tr: number[] = [0];
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    const prevClose = candles[i - 1].close;
    tr.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - prevClose),
        Math.abs(candles[i].low - prevClose)
      )
    );
  }

  let smoothedTR = 0;
  let smoothedPlus = 0;
  let smoothedMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothedTR += tr[i];
    smoothedPlus += plusDM[i];
    smoothedMinus += minusDM[i];
  }

  const dxValues: { index: number; dx: number }[] = [];
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      smoothedTR = smoothedTR - smoothedTR / period + tr[i];
      smoothedPlus = smoothedPlus - smoothedPlus / period + plusDM[i];
      smoothedMinus = smoothedMinus - smoothedMinus / period + minusDM[i];
    }
    if (smoothedTR === 0) {
      dxValues.push({ index: i, dx: 0 });
      continue;
    }
    const plusDI = (100 * smoothedPlus) / smoothedTR;
    const minusDI = (100 * smoothedMinus) / smoothedTR;
    const diSum = plusDI + minusDI;
    const dx = diSum === 0 ? 0 : (100 * Math.abs(plusDI - minusDI)) / diSum;
    dxValues.push({ index: i, dx });
  }

  if (dxValues.length < period) return result;
  let adx = 0;
  for (let i = 0; i < period; i++) {
    adx += dxValues[i].dx;
  }
  adx /= period;
  result[dxValues[period - 1].index] = adx;

  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i].dx) / period;
    result[dxValues[i].index] = adx;
  }
  return result;
}

export interface SupportResistanceLevel {
  price: number;
  kind: 'support' | 'resistance';
  touches: number;
}

export function detectSupportResistance(
  candles: Candle[],
  lookback = 120,
  window = 4,
  clusterPct = 0.0012
): SupportResistanceLevel[] {
  const slice = candles.slice(-lookback);
  if (slice.length < window * 2 + 1) return [];

  const pivots: { price: number; kind: 'support' | 'resistance' }[] = [];
  for (let i = window; i < slice.length - window; i++) {
    const h = slice[i].high;
    const l = slice[i].low;
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue;
      if (slice[j].high >= h) isHigh = false;
      if (slice[j].low <= l) isLow = false;
    }
    if (isHigh) pivots.push({ price: h, kind: 'resistance' });
    if (isLow) pivots.push({ price: l, kind: 'support' });
  }

  const levels: SupportResistanceLevel[] = [];
  for (const p of pivots) {
    const existing = levels.find(
      (lv) =>
        lv.kind === p.kind && Math.abs(lv.price - p.price) / lv.price <= clusterPct
    );
    if (existing) {
      existing.price =
        (existing.price * existing.touches + p.price) / (existing.touches + 1);
      existing.touches += 1;
    } else {
      levels.push({ price: p.price, kind: p.kind, touches: 1 });
    }
  }

  const resistances = levels
    .filter((l) => l.kind === 'resistance')
    .sort((a, b) => b.touches - a.touches)
    .slice(0, 2);
  const supports = levels
    .filter((l) => l.kind === 'support')
    .sort((a, b) => b.touches - a.touches)
    .slice(0, 2);

  return [...resistances, ...supports];
}
