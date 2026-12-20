import { getPairSpec } from './constants';
import { roundPrice } from './marketSim';
import { Candle, PairSymbol } from '../types/forex';

export interface FastForexPoint {
  date: string; // YYYY-MM-DD
  close: number;
}

/**
 * Converts real FastForex historical daily closing rates into clean OHLC candles.
 * No synthetic random noise is added: open is the prior day's real close, high/low
 * strictly bound open and close.
 */
export function convertSeriesToCandles(
  points: FastForexPoint[],
  pair: PairSymbol
): Candle[] {
  const spec = getPairSpec(pair);
  const sorted = [...points]
    .filter((p) => typeof p.close === 'number' && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const candles: Candle[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    const time = Date.parse(`${p.date}T00:00:00Z`);
    if (!Number.isFinite(time)) continue;

    const close = roundPrice(p.close, spec.decimals);
    const open = i > 0 ? roundPrice(sorted[i - 1].close, spec.decimals) : close;
    const high = roundPrice(Math.max(open, close), spec.decimals);
    const low = roundPrice(Math.min(open, close), spec.decimals);

    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume: 1,
      spreadPips: spec.baseSpreadPips,
    });
  }
  return candles;
}

/**
 * Applies a live FastForex spot quote to the active latest candle (updating close/high/low).
 */
export function applyLiveQuoteToCandles(
  candles: Candle[],
  pair: PairSymbol,
  livePrice: number,
  timestampMs = Date.now()
): Candle[] {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return candles;
  const spec = getPairSpec(pair);
  const price = roundPrice(livePrice, spec.decimals);

  if (candles.length === 0) {
    return [
      {
        time: timestampMs,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1,
        spreadPips: spec.baseSpreadPips,
      },
    ];
  }

  const next = [...candles];
  const last = next[next.length - 1];
  const lastDay = new Date(last.time).toISOString().slice(0, 10);
  const nowDay = new Date(timestampMs).toISOString().slice(0, 10);

  if (nowDay > lastDay) {
    next.push({
      time: Date.parse(`${nowDay}T00:00:00Z`),
      open: last.close,
      high: Math.max(last.close, price),
      low: Math.min(last.close, price),
      close: price,
      volume: 1,
      spreadPips: spec.baseSpreadPips,
    });
  } else {
    next[next.length - 1] = {
      ...last,
      close: price,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
    };
  }
  return next;
}
