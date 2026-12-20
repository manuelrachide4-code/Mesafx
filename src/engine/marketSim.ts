import { getPairSpec, TIMEFRAME_MS, TIMEFRAME_VOL_SCALE } from './constants';
import { Candle, PairSymbol, Timeframe, TradingSession } from '../types/forex';

export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 123456789;
  }

  next(): number {
    // Mulberry32 deterministic PRNG
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  normal(): number {
    const u1 = Math.max(1e-7, this.next());
    const u2 = this.next();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }
}

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getActiveSessions(epochMs: number): TradingSession[] {
  const hour = new Date(epochMs).getUTCHours();
  const active: TradingSession[] = [];
  if (hour >= 22 || hour < 7) active.push('Sydney');
  if (hour >= 0 && hour < 9) active.push('Tóquio');
  if (hour >= 7 && hour < 16) active.push('Londres');
  if (hour >= 12 && hour < 21) active.push('Nova York');
  if (active.length === 0) active.push('Sydney');
  return active;
}

function getLiquidityFactor(epochMs: number): number {
  const hour = new Date(epochMs).getUTCHours();
  // London/NY overlap highest liquidity & volatility
  if (hour >= 12 && hour < 16) return 1.38;
  if (hour >= 7 && hour < 12) return 1.15;
  if (hour >= 16 && hour < 20) return 1.0;
  if (hour >= 0 && hour < 7) return 0.78;
  return 0.65;
}

export interface MarketRegimeState {
  drift: number;
  volMult: number;
  barsRemaining: number;
  anchorPrice: number;
}

export function roundPrice(price: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(price * f) / f;
}

export function generateNextCandle(
  pair: PairSymbol,
  timeframe: Timeframe,
  prevCandle: Candle,
  rng: SeededRNG,
  regime: MarketRegimeState
): { candle: Candle; regime: MarketRegimeState } {
  const spec = getPairSpec(pair);
  const stepMs = TIMEFRAME_MS[timeframe];
  const volBase = spec.baseVolatility * TIMEFRAME_VOL_SCALE[timeframe];
  const nextTime = prevCandle.time + stepMs;

  let nextRegime = { ...regime };
  if (nextRegime.barsRemaining <= 0) {
    const roll = rng.next();
    if (roll < 0.34) {
      // Bullish trend regime
      nextRegime = {
        drift: volBase * (0.22 + rng.next() * 0.25),
        volMult: 0.9 + rng.next() * 0.45,
        barsRemaining: 16 + Math.floor(rng.next() * 34),
        anchorPrice: prevCandle.close,
      };
    } else if (roll < 0.68) {
      // Bearish trend regime
      nextRegime = {
        drift: -volBase * (0.22 + rng.next() * 0.25),
        volMult: 0.9 + rng.next() * 0.45,
        barsRemaining: 16 + Math.floor(rng.next() * 34),
        anchorPrice: prevCandle.close,
      };
    } else {
      // Mean-reverting range regime
      nextRegime = {
        drift: 0,
        volMult: 0.72 + rng.next() * 0.3,
        barsRemaining: 20 + Math.floor(rng.next() * 35),
        anchorPrice: prevCandle.close,
      };
    }
  } else {
    nextRegime.barsRemaining -= 1;
  }

  const liq = getLiquidityFactor(nextTime);
  const open = prevCandle.close;
  // Subtle mean reversion toward anchor during range regimes
  const revertPull =
    nextRegime.drift === 0
      ? ((nextRegime.anchorPrice - open) / open) * 0.08
      : 0;
  // Macro soft gravity prevents unrealistic drift far from realistic FX rates
  const macroPull = ((spec.seedPrice - open) / spec.seedPrice) * 0.002;

  const shock = rng.normal() * volBase * nextRegime.volMult * liq;
  const ret = nextRegime.drift + revertPull + macroPull + shock;
  const close = Math.max(spec.pipSize * 20, open * (1 + ret));

  const body = Math.abs(close - open);
  const wickScale = Math.max(body * 0.45, open * volBase * 0.55 * liq);
  const upperWick = Math.abs(rng.normal()) * wickScale * 0.65;
  const lowerWick = Math.abs(rng.normal()) * wickScale * 0.65;

  const high = roundPrice(Math.max(open, close) + upperWick, spec.decimals);
  const low = roundPrice(Math.min(open, close) - lowerWick, spec.decimals);
  const roundedOpen = roundPrice(open, spec.decimals);
  const roundedClose = roundPrice(close, spec.decimals);

  // Spread widens slightly during low liquidity or high volatility spikes
  const volSpike = Math.abs(ret) / Math.max(volBase, 1e-6);
  const spreadPips = Number(
    Math.max(
      spec.baseSpreadPips * 0.75,
      spec.baseSpreadPips * (1.28 - (liq - 0.65) * 0.5) + volSpike * 0.22
    ).toFixed(1)
  );

  const volume = Math.round(
    (600 + rng.next() * 900) * liq * (0.8 + volSpike * 0.55)
  );

  return {
    candle: {
      time: nextTime,
      open: roundedOpen,
      high,
      low,
      close: roundedClose,
      volume,
      spreadPips,
    },
    regime: nextRegime,
  };
}

export function generateCandles(
  pair: PairSymbol,
  timeframe: Timeframe,
  count: number,
  endTimeMs = Date.UTC(2026, 11, 19, 14, 0, 0),
  seedOffset = 0
): { candles: Candle[]; regime: MarketRegimeState; rng: SeededRNG } {
  const spec = getPairSpec(pair);
  const stepMs = TIMEFRAME_MS[timeframe];
  const rng = new SeededRNG(hashSeed(`${pair}:${timeframe}:${seedOffset}`));

  const startPrice = spec.seedPrice * (1 + rng.normal() * 0.008);
  const startTime = endTimeMs - count * stepMs;

  let regime: MarketRegimeState = {
    drift: 0,
    volMult: 1,
    barsRemaining: 0,
    anchorPrice: startPrice,
  };

  let prev: Candle = {
    time: startTime,
    open: roundPrice(startPrice, spec.decimals),
    high: roundPrice(startPrice * 1.0005, spec.decimals),
    low: roundPrice(startPrice * 0.9995, spec.decimals),
    close: roundPrice(startPrice, spec.decimals),
    volume: 900,
    spreadPips: spec.baseSpreadPips,
  };

  const candles: Candle[] = [prev];
  for (let i = 1; i < count; i++) {
    const next = generateNextCandle(pair, timeframe, prev, rng, regime);
    candles.push(next.candle);
    prev = next.candle;
    regime = next.regime;
  }

  return { candles, regime, rng };
}
