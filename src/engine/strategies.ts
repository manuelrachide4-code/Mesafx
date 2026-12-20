import { getPairSpec } from './constants';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
} from './indicators';
import { getActiveSessions } from './marketSim';
import {
  Candle,
  PairSymbol,
  SignalEvaluation,
  StrategyConfig,
} from '../types/forex';

export interface PrecomputedIndicators {
  closes: number[];
  emaFast: (number | null)[];
  emaSlow: (number | null)[];
  emaFilter: (number | null)[];
  rsi: (number | null)[];
  bb: ReturnType<typeof calcBollinger>;
  atr: (number | null)[];
  adx: (number | null)[];
  macd: ReturnType<typeof calcMACD>;
}

export function precomputeIndicators(
  candles: Candle[],
  strategy: StrategyConfig
): PrecomputedIndicators {
  const { params } = strategy;
  const closes = candles.map((c) => c.close);
  return {
    closes,
    emaFast: calcEMA(closes, params.emaFast),
    emaSlow: calcEMA(closes, params.emaSlow),
    emaFilter: calcEMA(closes, params.emaFilter),
    rsi: calcRSI(closes, params.rsiPeriod),
    bb: calcBollinger(closes, params.bbPeriod, params.bbStdDev),
    atr: calcATR(candles, params.atrPeriod),
    adx: calcADX(candles, params.adxPeriod),
    macd: calcMACD(closes, params.macdFast, params.macdSlow, params.macdSignal),
  };
}

export function evaluateAtBar(
  candles: Candle[],
  index: number,
  pair: PairSymbol,
  strategy: StrategyConfig,
  ind: PrecomputedIndicators
): SignalEvaluation {
  const spec = getPairSpec(pair);
  const { params, archetype } = strategy;
  const candle = candles[index];
  const price = candle.close;

  const emaF = ind.emaFast[index];
  const emaS = ind.emaSlow[index];
  const emaFPrev = index > 0 ? ind.emaFast[index - 1] : null;
  const emaSPrev = index > 0 ? ind.emaSlow[index - 1] : null;
  const emaFilt = ind.emaFilter[index];
  const rsiVal = ind.rsi[index];
  const rsiPrev = index > 0 ? ind.rsi[index - 1] : null;
  const atrVal = ind.atr[index];
  const adxVal = ind.adx[index];
  const bbCur = ind.bb[index];
  const bbPrev = index > 0 ? ind.bb[index - 1] : null;
  const macdHist = ind.macd.histogram[index];
  const macdHistPrev = index > 0 ? ind.macd.histogram[index - 1] : null;

  const baseIndicators = {
    price,
    emaFast: emaF,
    emaSlow: emaS,
    emaFilter: emaFilt,
    rsi: rsiVal,
    atr: atrVal,
    adx: adxVal,
    bbUpper: bbCur?.upper ?? null,
    bbLower: bbCur?.lower ?? null,
    macdHist,
  };

  const atrPips =
    atrVal !== null ? Math.max(6, atrVal / spec.pipSize) : Math.max(12, spec.baseSpreadPips * 12);
  const stopLossPips = Number((atrPips * params.atrStopMult).toFixed(1));
  const takeProfitPips = Number((atrPips * params.atrTakeMult).toFixed(1));

  if (index < 60 || atrVal === null) {
    return {
      action: 'HOLD',
      confidence: 0,
      reason: 'Histórico insuficiente para estabilizar indicadores',
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  // Spread filter
  if (candle.spreadPips > params.maxSpreadPips) {
    return {
      action: 'HOLD',
      confidence: 0,
      reason: `Spread (${candle.spreadPips} pips) acima do limite (${params.maxSpreadPips})`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  // Session filter
  const activeSessions = getActiveSessions(candle.time);
  const inAllowedSession =
    params.sessions.length === 0 ||
    activeSessions.some((s) => params.sessions.includes(s));
  if (!inAllowedSession) {
    return {
      action: 'HOLD',
      confidence: 0,
      reason: `Fora da janela de sessão (${activeSessions.join(', ')})`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  if (archetype === 'ema_adx') {
    if (
      emaF === null ||
      emaS === null ||
      emaFPrev === null ||
      emaSPrev === null ||
      adxVal === null
    ) {
      return {
        action: 'HOLD',
        confidence: 0,
        reason: 'Aguardando convergência de EMA/ADX',
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    const crossUp = emaFPrev <= emaSPrev && emaF > emaS;
    const crossDown = emaFPrev >= emaSPrev && emaF < emaS;
    const trendStrong = adxVal >= params.adxMin;
    const aboveFilter = !params.useTrendFilter || emaFilt === null || price > emaFilt;
    const belowFilter = !params.useTrendFilter || emaFilt === null || price < emaFilt;

    if (crossUp && trendStrong && aboveFilter) {
      const conf = Math.min(95, Math.round(58 + (adxVal - params.adxMin) * 1.4));
      return {
        action: 'BUY',
        confidence: conf,
        reason: `EMA ${params.emaFast} cruzou acima da EMA ${params.emaSlow} com ADX ${adxVal.toFixed(1)}`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    if (crossDown && trendStrong && belowFilter) {
      const conf = Math.min(95, Math.round(58 + (adxVal - params.adxMin) * 1.4));
      return {
        action: 'SELL',
        confidence: conf,
        reason: `EMA ${params.emaFast} cruzou abaixo da EMA ${params.emaSlow} com ADX ${adxVal.toFixed(1)}`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    const bias = emaF > emaS ? 'viés altista' : 'viés baixista';
    return {
      action: 'HOLD',
      confidence: Math.round(Math.min(45, adxVal)),
      reason: `Sem cruzamento confirmado (${bias}, ADX ${adxVal.toFixed(1)})`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  if (archetype === 'bollinger_rsi') {
    if (
      !bbCur ||
      !bbPrev ||
      bbCur.lower === null ||
      bbCur.upper === null ||
      bbPrev.lower === null ||
      bbPrev.upper === null ||
      rsiVal === null ||
      rsiPrev === null
    ) {
      return {
        action: 'HOLD',
        confidence: 0,
        reason: 'Aguardando bandas de Bollinger e RSI',
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    const prevCandle = candles[index - 1];
    const aboveFilter = !params.useTrendFilter || emaFilt === null || price > emaFilt;
    const belowFilter = !params.useTrendFilter || emaFilt === null || price < emaFilt;

    const bounceLower =
      (prevCandle.low <= bbPrev.lower || candle.low <= bbCur.lower) &&
      price > bbCur.lower &&
      rsiPrev <= params.rsiOversold + 4 &&
      rsiVal > rsiPrev;

    const rejectUpper =
      (prevCandle.high >= bbPrev.upper || candle.high >= bbCur.upper) &&
      price < bbCur.upper &&
      rsiPrev >= params.rsiOverbought - 4 &&
      rsiVal < rsiPrev;

    if (bounceLower && aboveFilter) {
      const conf = Math.min(92, Math.round(62 + Math.max(0, params.rsiOversold - rsiPrev) * 2));
      return {
        action: 'BUY',
        confidence: conf,
        reason: `Rejeição da banda inferior de Bollinger com RSI saindo de ${rsiPrev.toFixed(1)}`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    if (rejectUpper && belowFilter) {
      const conf = Math.min(92, Math.round(62 + Math.max(0, rsiPrev - params.rsiOverbought) * 2));
      return {
        action: 'SELL',
        confidence: conf,
        reason: `Rejeição da banda superior de Bollinger com RSI saindo de ${rsiPrev.toFixed(1)}`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    return {
      action: 'HOLD',
      confidence: 20,
      reason: `Preço dentro das bandas (RSI ${rsiVal.toFixed(1)})`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  if (archetype === 'session_breakout') {
    const lookback = Math.max(8, Math.min(80, params.breakoutLookback));
    if (index <= lookback) {
      return {
        action: 'HOLD',
        confidence: 0,
        reason: 'Aguardando formação do canal de rompimento',
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = index - lookback; j < index; j++) {
      if (candles[j].high > highest) highest = candles[j].high;
      if (candles[j].low < lowest) lowest = candles[j].low;
    }

    const prevClose = candles[index - 1].close;
    const aboveFilter = !params.useTrendFilter || emaFilt === null || price > emaFilt;
    const belowFilter = !params.useTrendFilter || emaFilt === null || price < emaFilt;
    const adxOk = adxVal === null || adxVal >= params.adxMin - 2;

    if (price > highest && prevClose <= highest && aboveFilter && adxOk) {
      return {
        action: 'BUY',
        confidence: 76,
        reason: `Rompimento de máxima de ${lookback} velas (${highest.toFixed(spec.decimals)})`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    if (price < lowest && prevClose >= lowest && belowFilter && adxOk) {
      return {
        action: 'SELL',
        confidence: 76,
        reason: `Rompimento de mínima de ${lookback} velas (${lowest.toFixed(spec.decimals)})`,
        stopLossPips,
        takeProfitPips,
        indicators: baseIndicators,
      };
    }

    return {
      action: 'HOLD',
      confidence: 25,
      reason: `Consolidando no canal (${lookback} velas)`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  // triple_confluence: EMA + MACD histogram flip + RSI zone
  if (
    emaF === null ||
    emaS === null ||
    macdHist === null ||
    macdHistPrev === null ||
    rsiVal === null
  ) {
    return {
      action: 'HOLD',
      confidence: 0,
      reason: 'Aguardando alinhamento EMA/MACD/RSI',
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  const aboveFilter = !params.useTrendFilter || emaFilt === null || price > emaFilt;
  const belowFilter = !params.useTrendFilter || emaFilt === null || price < emaFilt;

  const bullAlign =
    emaF > emaS &&
    aboveFilter &&
    macdHistPrev <= 0 &&
    macdHist > 0 &&
    rsiVal >= 45 &&
    rsiVal <= params.rsiOverbought;

  const bearAlign =
    emaF < emaS &&
    belowFilter &&
    macdHistPrev >= 0 &&
    macdHist < 0 &&
    rsiVal <= 55 &&
    rsiVal >= params.rsiOversold;

  if (bullAlign) {
    return {
      action: 'BUY',
      confidence: 82,
      reason: `Confluência altista: EMA ${params.emaFast}>${params.emaSlow}, MACD virou positivo, RSI ${rsiVal.toFixed(1)}`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  if (bearAlign) {
    return {
      action: 'SELL',
      confidence: 82,
      reason: `Confluência baixista: EMA ${params.emaFast}<${params.emaSlow}, MACD virou negativo, RSI ${rsiVal.toFixed(1)}`,
      stopLossPips,
      takeProfitPips,
      indicators: baseIndicators,
    };
  }

  return {
    action: 'HOLD',
    confidence: 30,
    reason: `Aguardando confluência tripla (RSI ${rsiVal.toFixed(1)})`,
    stopLossPips,
    takeProfitPips,
    indicators: baseIndicators,
  };
}

export function evaluateStrategySignal(
  candles: Candle[],
  pair: PairSymbol,
  strategy: StrategyConfig
): SignalEvaluation {
  const ind = precomputeIndicators(candles, strategy);
  return evaluateAtBar(candles, candles.length - 1, pair, strategy, ind);
}
