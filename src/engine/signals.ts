import { DEFAULT_INDICATOR_CONFIG, getPairSpec } from './constants';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
} from './indicators';
import { roundPrice } from './marketSim';
import {
  Candle,
  IndicatorConfig,
  IndicatorKey,
  PairSymbol,
  SignalMode,
} from '../types/forex';

export interface SignalUserConfig {
  enabledIndicators: IndicatorKey[];
  indicatorConfig: IndicatorConfig;
}

export type ConsensusAction = 'BUY' | 'SELL' | 'WAIT';

export interface IndicatorVote {
  name: string;
  reading: string;
  vote: ConsensusAction;
  note: string;
  weight?: number;
}

export interface PairSignalReport {
  pair: PairSymbol;
  mode: SignalMode;
  action: ConsensusAction;
  label: 'COMPRA' | 'VENDA' | 'AGUARDAR';
  strength: 'Forte' | 'Moderado' | 'Neutro';
  buyVotes: number;
  sellVotes: number;
  waitVotes: number;
  totalVotes: number;
  buyScore: number;
  sellScore: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  stopLossPips: number;
  tp1Pips: number;
  tp2Pips: number;
  rr1: number;
  rr2: number;
  spreadPips: number;
  atrPips: number;
  votes: IndicatorVote[];
  summary: string;
  generatedAt: number;
}

type VoteKind = 'emaCross' | 'emaMacro' | 'rsi' | 'macd' | 'bollinger' | 'momentum';

function getIndicatorWeight(kind: VoteKind, mode: SignalMode): number {
  if (mode === 'trend') {
    if (kind === 'emaCross' || kind === 'emaMacro') return 2;
    if (kind === 'momentum') return 2;
    return 1;
  }
  if (mode === 'scalper') {
    if (kind === 'rsi' || kind === 'macd' || kind === 'bollinger') return 2;
    return 1;
  }
  // balanced
  if (kind === 'emaCross') return 1.5;
  return 1;
}

export function buildPairSignalReport(
  pair: PairSymbol,
  candles: Candle[],
  livePriceOverride?: number,
  mode: SignalMode = 'balanced',
  userConfig?: SignalUserConfig
): PairSignalReport {
  const spec = getPairSpec(pair);
  const lastCandle = candles[candles.length - 1];
  const price =
    typeof livePriceOverride === 'number' &&
    Number.isFinite(livePriceOverride) &&
    livePriceOverride > 0
      ? roundPrice(livePriceOverride, spec.decimals)
      : lastCandle?.close ?? spec.seedPrice;

  const spreadPips = lastCandle?.spreadPips ?? spec.baseSpreadPips;
  const closes = candles.map((c) => c.close);
  if (closes.length > 0 && livePriceOverride) {
    closes[closes.length - 1] = price;
  }

  const len = closes.length;
  const isShort = len < 50;
  const cfg = userConfig?.indicatorConfig ?? DEFAULT_INDICATOR_CONFIG;
  const enabledSet = new Set<IndicatorKey>(
    userConfig?.enabledIndicators?.length
      ? userConfig.enabledIndicators
      : ['emaCross', 'emaMacro', 'rsi', 'macd', 'bollinger', 'momentum']
  );

  // Clamp user-selected periods safely when series is shorter (e.g. FastForex 14-day trial window)
  const clampP = (desired: number, min: number, fallbackMax: number) =>
    Math.max(min, Math.min(desired, Math.max(min, fallbackMax)));

  const pEmaFast = isShort
    ? clampP(Math.min(cfg.emaFast, 5), 2, len - 2)
    : Math.max(2, cfg.emaFast);
  const pEmaSlow = isShort
    ? clampP(Math.min(cfg.emaSlow, 8), pEmaFast + 1, len - 1)
    : Math.max(pEmaFast + 1, cfg.emaSlow);
  const pEmaMacro = isShort
    ? clampP(Math.min(cfg.emaMacro, 10), 4, len - 2)
    : Math.max(5, cfg.emaMacro);
  const pRsi = isShort
    ? clampP(Math.min(cfg.rsiPeriod, 7), 4, len - 3)
    : Math.max(3, cfg.rsiPeriod);
  const pMacdFast = isShort ? clampP(Math.min(cfg.macdFast, 5), 2, len - 4) : cfg.macdFast;
  const pMacdSlow = isShort
    ? clampP(Math.min(cfg.macdSlow, 10), pMacdFast + 1, len - 3)
    : Math.max(pMacdFast + 1, cfg.macdSlow);
  const pMacdSig = isShort ? clampP(Math.min(cfg.macdSignal, 3), 2, len - 2) : cfg.macdSignal;
  const pBb = isShort ? clampP(Math.min(cfg.bbPeriod, 10), 4, len - 2) : cfg.bbPeriod;
  const pBbStd = Math.max(0.5, Math.min(5, cfg.bbStdDev || 2));
  const pAtr = isShort ? clampP(7, 4, len - 2) : 14;

  const emaFastArr = calcEMA(closes, pEmaFast);
  const emaSlowArr = calcEMA(closes, pEmaSlow);
  const emaMacroArr = calcEMA(closes, pEmaMacro);
  const rsiArr = calcRSI(closes, pRsi);
  const macd = calcMACD(closes, pMacdFast, pMacdSlow, pMacdSig);
  const bbArr = calcBollinger(closes, pBb, pBbStd);
  const adxArr = len >= 28 ? calcADX(candles, 14) : [];
  const atrArr = calcATR(candles, pAtr);

  const i = len - 1;
  const emaFast = i >= 0 ? emaFastArr[i] : null;
  const emaSlow = i >= 0 ? emaSlowArr[i] : null;
  const emaMacro = i >= 0 ? emaMacroArr[i] : null;
  const rsi = i >= 0 ? rsiArr[i] : null;
  const macdHist = i >= 0 ? macd.histogram[i] : null;
  const macdHistPrev = i > 0 ? macd.histogram[i - 1] : null;
  const bb = i >= 0 ? bbArr[i] : null;
  const adx = adxArr.length > i && i >= 0 ? adxArr[i] : null;
  const atr = i >= 0 ? atrArr[i] : null;

  const votes: IndicatorVote[] = [];

  // 1. EMA crossover
  if (enabledSet.has('emaCross') && emaFast !== null && emaSlow !== null) {
    const w = getIndicatorWeight('emaCross', mode);
    if (emaFast > emaSlow) {
      votes.push({
        name: `EMA (${pEmaFast}/${pEmaSlow})`,
        reading: `${emaFast.toFixed(spec.decimals)} > ${emaSlow.toFixed(spec.decimals)}`,
        vote: 'BUY',
        note: 'Média rápida acima da lenta',
        weight: w,
      });
    } else if (emaFast < emaSlow) {
      votes.push({
        name: `EMA (${pEmaFast}/${pEmaSlow})`,
        reading: `${emaFast.toFixed(spec.decimals)} < ${emaSlow.toFixed(spec.decimals)}`,
        vote: 'SELL',
        note: 'Média rápida abaixo da lenta',
        weight: w,
      });
    } else {
      votes.push({
        name: `EMA (${pEmaFast}/${pEmaSlow})`,
        reading: emaFast.toFixed(spec.decimals),
        vote: 'WAIT',
        note: 'Médias convergindo',
        weight: w,
      });
    }
  }

  // 2. Macro Trend EMA
  if (enabledSet.has('emaMacro') && emaMacro !== null) {
    const w = getIndicatorWeight('emaMacro', mode);
    const diffPips = (price - emaMacro) / spec.pipSize;
    if (diffPips > 1.5) {
      votes.push({
        name: `Tendência EMA (${pEmaMacro})`,
        reading: `+${diffPips.toFixed(1)}p`,
        vote: 'BUY',
        note: 'Acima da média',
        weight: w,
      });
    } else if (diffPips < -1.5) {
      votes.push({
        name: `Tendência EMA (${pEmaMacro})`,
        reading: `${diffPips.toFixed(1)}p`,
        vote: 'SELL',
        note: 'Abaixo da média',
        weight: w,
      });
    } else {
      votes.push({
        name: `Tendência EMA (${pEmaMacro})`,
        reading: `${diffPips.toFixed(1)}p`,
        vote: 'WAIT',
        note: 'Próximo da média',
        weight: w,
      });
    }
  }

  // 3. RSI
  if (enabledSet.has('rsi') && rsi !== null) {
    const w = getIndicatorWeight('rsi', mode);
    if (rsi <= cfg.rsiOversold) {
      votes.push({
        name: `RSI (${pRsi})`,
        reading: rsi.toFixed(1),
        vote: 'BUY',
        note: 'Sobrevenda',
        weight: w,
      });
    } else if (rsi >= cfg.rsiOverbought) {
      votes.push({
        name: `RSI (${pRsi})`,
        reading: rsi.toFixed(1),
        vote: 'SELL',
        note: 'Sobrecompra',
        weight: w,
      });
    } else if (rsi >= 52) {
      votes.push({
        name: `RSI (${pRsi})`,
        reading: rsi.toFixed(1),
        vote: 'BUY',
        note: 'Força compradora',
        weight: w,
      });
    } else if (rsi <= 48) {
      votes.push({
        name: `RSI (${pRsi})`,
        reading: rsi.toFixed(1),
        vote: 'SELL',
        note: 'Força vendedora',
        weight: w,
      });
    } else {
      votes.push({
        name: `RSI (${pRsi})`,
        reading: rsi.toFixed(1),
        vote: 'WAIT',
        note: 'Zona neutra',
        weight: w,
      });
    }
  }

  // 4. MACD
  if (enabledSet.has('macd') && macdHist !== null && macdHistPrev !== null) {
    const w = getIndicatorWeight('macd', mode);
    if (macdHist > 0 || (macdHist < 0 && macdHist > macdHistPrev)) {
      votes.push({
        name: `MACD (${pMacdFast},${pMacdSlow},${pMacdSig})`,
        reading: `${macdHist >= 0 ? '+' : ''}${(macdHist / spec.pipSize).toFixed(1)}p`,
        vote: 'BUY',
        note: macdHist > 0 ? 'Histograma positivo' : 'Reversão compradora',
        weight: w,
      });
    } else if (macdHist < 0 || (macdHist > 0 && macdHist < macdHistPrev)) {
      votes.push({
        name: `MACD (${pMacdFast},${pMacdSlow},${pMacdSig})`,
        reading: `${macdHist >= 0 ? '+' : ''}${(macdHist / spec.pipSize).toFixed(1)}p`,
        vote: 'SELL',
        note: macdHist < 0 ? 'Histograma negativo' : 'Perda de força',
        weight: w,
      });
    } else {
      votes.push({
        name: `MACD (${pMacdFast},${pMacdSlow},${pMacdSig})`,
        reading: '0.0p',
        vote: 'WAIT',
        note: 'Neutro',
        weight: w,
      });
    }
  }

  // 5. Bollinger Bands
  if (enabledSet.has('bollinger') && bb && bb.upper !== null && bb.lower !== null && bb.middle !== null) {
    const w = getIndicatorWeight('bollinger', mode);
    const pos =
      bb.upper > bb.lower ? (price - bb.lower) / (bb.upper - bb.lower) : 0.5;
    if (pos <= 0.30) {
      votes.push({
        name: `Bollinger (${pBb},${pBbStd})`,
        reading: `${Math.round(pos * 100)}%`,
        vote: 'BUY',
        note: 'Banda inferior',
        weight: w,
      });
    } else if (pos >= 0.70) {
      votes.push({
        name: `Bollinger (${pBb},${pBbStd})`,
        reading: `${Math.round(pos * 100)}%`,
        vote: 'SELL',
        note: 'Banda superior',
        weight: w,
      });
    } else {
      votes.push({
        name: `Bollinger (${pBb},${pBbStd})`,
        reading: `${Math.round(pos * 100)}%`,
        vote: 'WAIT',
        note: 'Canal central',
        weight: w,
      });
    }
  }

  // 6. ADX (long series) or real price Momentum 5d (short series)
  if (enabledSet.has('momentum') && adx !== null) {
    const w = getIndicatorWeight('momentum', mode);
    const dir =
      emaFast !== null && emaSlow !== null
        ? emaFast > emaSlow
          ? 'BUY'
          : 'SELL'
        : 'WAIT';
    if (adx >= 20 && dir !== 'WAIT') {
      votes.push({
        name: 'ADX (14)',
        reading: adx.toFixed(1),
        vote: dir,
        note: 'Tendência confirmada',
        weight: w,
      });
    } else {
      votes.push({
        name: 'ADX (14)',
        reading: adx.toFixed(1),
        vote: 'WAIT',
        note: 'Força fraca (< 20)',
        weight: w,
      });
    }
  } else if (enabledSet.has('momentum') && len >= 6) {
    const w = getIndicatorWeight('momentum', mode);
    const lookback = Math.min(5, len - 1);
    const prev = closes[len - 1 - lookback];
    const diffPips = (price - prev) / spec.pipSize;
    if (diffPips > 8) {
      votes.push({
        name: `Momentum (${lookback}d)`,
        reading: `+${diffPips.toFixed(1)}p`,
        vote: 'BUY',
        note: 'Variação positiva',
        weight: w,
      });
    } else if (diffPips < -8) {
      votes.push({
        name: `Momentum (${lookback}d)`,
        reading: `${diffPips.toFixed(1)}p`,
        vote: 'SELL',
        note: 'Variação negativa',
        weight: w,
      });
    } else {
      votes.push({
        name: `Momentum (${lookback}d)`,
        reading: `${diffPips >= 0 ? '+' : ''}${diffPips.toFixed(1)}p`,
        vote: 'WAIT',
        note: 'Lateral',
        weight: w,
      });
    }
  }

  const buyVotes = votes.filter((v) => v.vote === 'BUY').length;
  const sellVotes = votes.filter((v) => v.vote === 'SELL').length;
  const waitVotes = votes.filter((v) => v.vote === 'WAIT').length;
  const totalVotes = Math.max(1, votes.length);

  const buyScore = Number(
    votes
      .filter((v) => v.vote === 'BUY')
      .reduce((acc, v) => acc + (v.weight ?? 1), 0)
      .toFixed(2)
  );
  const sellScore = Number(
    votes
      .filter((v) => v.vote === 'SELL')
      .reduce((acc, v) => acc + (v.weight ?? 1), 0)
      .toFixed(2)
  );

  const diff = Number((buyScore - sellScore).toFixed(2));

  let action: ConsensusAction = 'WAIT';
  let label: PairSignalReport['label'] = 'AGUARDAR';
  let strength: PairSignalReport['strength'] = 'Neutro';

  // Decisive directional edge based on weighted consensus (WAIT only on genuine tie or 0 directional votes)
  if (diff > 0 && buyVotes >= 1) {
    action = 'BUY';
    label = 'COMPRA';
    strength = diff >= 3 || (buyVotes >= 4 && sellVotes <= 1) ? 'Forte' : 'Moderado';
  } else if (diff < 0 && sellVotes >= 1) {
    action = 'SELL';
    label = 'VENDA';
    strength = Math.abs(diff) >= 3 || (sellVotes >= 4 && buyVotes <= 1) ? 'Forte' : 'Moderado';
  }

  const atrPips =
    atr !== null
      ? Number(Math.max(8, atr / spec.pipSize).toFixed(1))
      : Number(Math.max(14, spec.baseSpreadPips * 14).toFixed(1));
  const stopLossPips = Number((atrPips * 1.5).toFixed(1));
  const tp1Pips = Number((stopLossPips * 1.5).toFixed(1));
  const tp2Pips = Number((stopLossPips * 2.5).toFixed(1));

  const slDist = stopLossPips * spec.pipSize;
  const tp1Dist = tp1Pips * spec.pipSize;
  const tp2Dist = tp2Pips * spec.pipSize;

  const isSell = action === 'SELL';
  const stopLoss = roundPrice(isSell ? price + slDist : price - slDist, spec.decimals);
  const takeProfit1 = roundPrice(isSell ? price - tp1Dist : price + tp1Dist, spec.decimals);
  const takeProfit2 = roundPrice(isSell ? price - tp2Dist : price + tp2Dist, spec.decimals);

  const summary =
    action === 'BUY'
      ? `${buyVotes}/${totalVotes} indicam COMPRA (${strength.toLowerCase()}).`
      : action === 'SELL'
      ? `${sellVotes}/${totalVotes} indicam VENDA (${strength.toLowerCase()}).`
      : `Empate (${buyVotes}C · ${sellVotes}V · ${waitVotes}N).`;

  return {
    pair,
    mode,
    action,
    label,
    strength,
    buyVotes,
    sellVotes,
    waitVotes,
    totalVotes,
    buyScore,
    sellScore,
    entryPrice: price,
    stopLoss,
    takeProfit1,
    takeProfit2,
    stopLossPips,
    tp1Pips,
    tp2Pips,
    rr1: 1.5,
    rr2: 2.5,
    spreadPips,
    atrPips,
    votes,
    summary,
    generatedAt: Date.now(),
  };
}

export function formatSignalShareText(report: PairSignalReport, sourceLabel: string): string {
  const spec = getPairSpec(report.pair);
  const lines = [
    `MesaFX · ${report.label} (${report.strength})`,
    `${report.pair} · ${sourceLabel}`,
    `Votos: ${report.buyVotes}C / ${report.sellVotes}V / ${report.waitVotes}N`,
    `Entrada: ${report.entryPrice.toFixed(spec.decimals)}`,
    `SL: ${report.stopLoss.toFixed(spec.decimals)} (${report.stopLossPips.toFixed(1)}p)`,
    `TP1: ${report.takeProfit1.toFixed(spec.decimals)} (${report.tp1Pips.toFixed(1)}p)`,
    `TP2: ${report.takeProfit2.toFixed(spec.decimals)} (${report.tp2Pips.toFixed(1)}p)`,
  ];
  return lines.join('\n');
}
