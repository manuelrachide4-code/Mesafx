import { calcBollinger, calcEMA, calcMACD, calcRSI } from './indicators';

export type DerivMarketGroup = 'Sintéticos 24/7' | 'Forex';

export interface DerivSymbolSpec {
  symbol: string;
  label: string;
  group: DerivMarketGroup;
  decimals: number;
  minDurationTicks: number;
}

export const DERIV_SYMBOLS: DerivSymbolSpec[] = [
  // Synthetic Volatility Indices (24/7)
  { symbol: 'R_10', label: 'Volatility 10 Index', group: 'Sintéticos 24/7', decimals: 3, minDurationTicks: 5 },
  { symbol: 'R_25', label: 'Volatility 25 Index', group: 'Sintéticos 24/7', decimals: 3, minDurationTicks: 5 },
  { symbol: 'R_50', label: 'Volatility 50 Index', group: 'Sintéticos 24/7', decimals: 4, minDurationTicks: 5 },
  { symbol: 'R_75', label: 'Volatility 75 Index', group: 'Sintéticos 24/7', decimals: 4, minDurationTicks: 5 },
  { symbol: 'R_100', label: 'Volatility 100 Index', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ10V', label: 'Volatility 10 (1s) · rápido', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ25V', label: 'Volatility 25 (1s) · rápido', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s) · rápido', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s) · rápido', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s) · rápido', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  // Forex & Gold
  { symbol: 'frxEURUSD', label: 'EUR/USD', group: 'Forex', decimals: 5, minDurationTicks: 5 },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', group: 'Forex', decimals: 5, minDurationTicks: 5 },
  { symbol: 'frxUSDJPY', label: 'USD/JPY', group: 'Forex', decimals: 3, minDurationTicks: 5 },
  { symbol: 'frxAUDUSD', label: 'AUD/USD', group: 'Forex', decimals: 5, minDurationTicks: 5 },
  { symbol: 'frxUSDCHF', label: 'USD/CHF', group: 'Forex', decimals: 5, minDurationTicks: 5 },
  { symbol: 'frxUSDCAD', label: 'USD/CAD', group: 'Forex', decimals: 5, minDurationTicks: 5 },
  { symbol: 'frxEURJPY', label: 'EUR/JPY', group: 'Forex', decimals: 3, minDurationTicks: 5 },
  { symbol: 'frxGBPJPY', label: 'GBP/JPY', group: 'Forex', decimals: 3, minDurationTicks: 5 },
  { symbol: 'frxXAUUSD', label: 'XAU/USD (Ouro)', group: 'Forex', decimals: 2, minDurationTicks: 5 },
];

export function getDerivSymbolSpec(symbol: string): DerivSymbolSpec {
  return (
    DERIV_SYMBOLS.find((s) => s.symbol === symbol) ?? {
      symbol,
      label: symbol,
      group: 'Sintéticos 24/7',
      decimals: 4,
      minDurationTicks: 5,
    }
  );
}

export type DerivStrategyMode =
  | 'auto_consenso'
  | 'muralha_institucional'
  | 'pullback_sniper'
  | 'escudo_tendencia'
  | 'pulso_bollinger'
  | 'sniper_rompimento'
  | 'ema_rsi'
  | 'momentum'
  | 'rsi_reversal';

export type DerivContractType = 'CALL' | 'PUT';
export type DerivDurationUnit = 't' | 'm';
export type DerivMarketRegime = 'Tendência' | 'Reversão' | 'Lateral / Ruído' | 'A analisar';

export interface DerivStrategyMeta {
  id: DerivStrategyMode;
  name: string;
  badge: string;
  description: string;
  idealDuration: number;
  idealDurationUnit: DerivDurationUnit;
  recommendedMinConfidence: number;
}

export const DERIV_STRATEGIES: DerivStrategyMeta[] = [
  {
    id: 'auto_consenso',
    name: 'MesaFX Consenso Pro',
    badge: 'Recomendada',
    description:
      'Reúne 5 motores independentes (Triple EMA, MACD, Pullback, Bollinger e Rompimento) e bloqueia sinais contra o ruído ou com votos opostos.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 74,
  },
  {
    id: 'muralha_institucional',
    name: 'Muralha Alta Precisão',
    badge: 'Máx. filtro',
    description:
      'Só dispara quando Triple EMA (7/18/34), força direcional (ER ≥ 0,32), histograma MACD e zona saudável de RSI coincidem ao mesmo tempo.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 78,
  },
  {
    id: 'pullback_sniper',
    name: 'Reteste de Tendência Pro',
    badge: 'Sniper',
    description:
      'Evita correr atrás de esticadas: espera um recuo controlado até a EMA 7 dentro da tendência principal e entra no primeiro tick de retomada.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 72,
  },
  {
    id: 'escudo_tendencia',
    name: 'Escudo de Tendência',
    badge: 'Equilibrada',
    description:
      'Triple EMA (7/18/34) + filtro anti-ruído + RSI em zona saudável. Ignora mercados laterais e acompanha direções limpas.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 68,
  },
  {
    id: 'pulso_bollinger',
    name: 'Pulso Bollinger + RSI',
    badge: 'Reversão',
    description:
      'Aguarda toque fora das Bandas de Bollinger (20, 2) com largura mínima, RSI esticado e confirmação real de rejeição no tick.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 68,
  },
  {
    id: 'sniper_rompimento',
    name: 'Sniper de Rompimento',
    badge: 'Rompimento',
    description:
      'Entra quando o preço rompe máxima/mínima dos últimos 15 ticks com aceleração acima da média e alinhamento de EMA.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 68,
  },
  {
    id: 'ema_rsi',
    name: 'Fluxo EMA + RSI',
    badge: 'Clássica',
    description:
      'Alinhamento rápido entre EMA 7 e EMA 18 confirmado por RSI 14 e filtro básico de direção para entradas contínuas.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 62,
  },
  {
    id: 'momentum',
    name: 'Turbo Momentum',
    badge: 'Rápida',
    description:
      'Ultra-rápida: analisa 12 ticks e dispara em impulsos de 2 ticks seguidos alinhados às EMAs 5/12.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 55,
  },
  {
    id: 'rsi_reversal',
    name: 'Caçador de Extremos',
    badge: 'Contra-tendência',
    description:
      'Procura sobrevenda (RSI ≤ 26) ou sobrecompra (RSI ≥ 74) com primeiro tick de rejeição e banda esticada.',
    idealDuration: 5,
    idealDurationUnit: 't',
    recommendedMinConfidence: 65,
  },
];

export function getDerivStrategyMeta(id: DerivStrategyMode): DerivStrategyMeta {
  return DERIV_STRATEGIES.find((s) => s.id === id) ?? DERIV_STRATEGIES[0];
}

export interface DerivSignalResult {
  action: DerivContractType | 'HOLD';
  confidence: number; // 0..95 (honest confluence score, never fake 98-100%)
  trend: 'Alta' | 'Baixa' | 'Lateral';
  regime: DerivMarketRegime;
  efficiency: number; // Kaufman Efficiency Ratio 0..1
  reason: string;
  emaFast: number | null;
  emaSlow: number | null;
  rsi: number | null;
  macdHist?: number | null;
  votesCall?: number;
  votesPut?: number;
  totalEngines?: number;
  requiredTicks: number;
}

export interface DerivStrategyLiveStat {
  id: DerivStrategyMode;
  name: string;
  wins: number;
  losses: number;
  total: number;
  winRatePct: number | null; // null when insufficient non-overlapping signals
}

export interface DerivBotConfig {
  symbol: string;
  strategy: DerivStrategyMode;
  stake: number;
  duration: number;
  durationUnit: DerivDurationUnit;
  takeProfitSession: number;
  stopLossSession: number;
  cooldownSeconds: number;
  maxConsecutiveLosses: number;
  minConfidence: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
}

export const DEFAULT_DERIV_CONFIG: DerivBotConfig = {
  symbol: 'R_100',
  strategy: 'auto_consenso',
  stake: 1,
  duration: 5,
  durationUnit: 't',
  takeProfitSession: 15,
  stopLossSession: 10,
  cooldownSeconds: 1,
  maxConsecutiveLosses: 3,
  minConfidence: 70,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  martingaleMaxSteps: 2,
};

function calcAverageTickMove(prices: number[], lookback = 14): number {
  const start = Math.max(1, prices.length - lookback);
  let total = 0;
  let count = 0;
  for (let i = start; i < prices.length; i += 1) {
    total += Math.abs(prices[i] - prices[i - 1]);
    count += 1;
  }
  return count > 0 ? total / count : 0;
}

/**
 * Kaufman Efficiency Ratio (0..1): measures how clean vs noisy recent ticks are.
 * Values >= 0.35 indicate directional flow; < 0.20 indicates chop/random noise.
 */
export function calcEfficiencyRatio(prices: number[], lookback = 16): number {
  if (prices.length < 3) return 0;
  const end = prices.length - 1;
  const start = Math.max(0, end - lookback);
  const netMove = Math.abs(prices[end] - prices[start]);
  let pathLength = 0;
  for (let i = start + 1; i <= end; i += 1) {
    pathLength += Math.abs(prices[i] - prices[i - 1]);
  }
  if (pathLength <= 1e-12) return 0;
  return Math.max(0, Math.min(1, netMove / pathLength));
}

export function detectMarketRegime(prices: number[]): {
  regime: DerivMarketRegime;
  efficiency: number;
} {
  if (prices.length < 20) {
    return { regime: 'A analisar', efficiency: 0 };
  }
  const er = calcEfficiencyRatio(prices, 16);
  const bbSeries = calcBollinger(prices, 20, 2);
  const last = prices.length - 1;
  const bb = bbSeries[last];
  const nearEdge =
    bb.upper !== null &&
    bb.lower !== null &&
    (prices[last] >= bb.upper * 0.9999 || prices[last] <= bb.lower * 1.0001);

  if (er >= 0.34) {
    return { regime: 'Tendência', efficiency: er };
  }
  if (nearEdge && er >= 0.14) {
    return { regime: 'Reversão', efficiency: er };
  }
  return { regime: 'Lateral / Ruído', efficiency: er };
}

function getTrend(
  emaFast: number | null,
  emaSlow: number | null,
  avgMove: number
): 'Alta' | 'Baixa' | 'Lateral' {
  if (emaFast === null || emaSlow === null) return 'Lateral';
  const spread = emaFast - emaSlow;
  const threshold = avgMove * 0.2;
  if (spread > threshold) return 'Alta';
  if (spread < -threshold) return 'Baixa';
  return 'Lateral';
}

function evaluateCoreStrategy(
  prices: number[],
  strategy: Exclude<DerivStrategyMode, 'auto_consenso'>
): DerivSignalResult {
  const requiredTicks =
    strategy === 'momentum'
      ? 12
      : strategy === 'muralha_institucional' || strategy === 'escudo_tendencia' || strategy === 'pullback_sniper'
      ? 35
      : 22;

  const { regime, efficiency } = detectMarketRegime(prices);

  if (prices.length < requiredTicks) {
    return {
      action: 'HOLD',
      confidence: 0,
      trend: 'Lateral',
      regime,
      efficiency,
      reason: `A recolher ticks (${prices.length}/${requiredTicks})...`,
      emaFast: null,
      emaSlow: null,
      rsi: null,
      macdHist: null,
      requiredTicks,
    };
  }

  const fastSeries = calcEMA(prices, strategy === 'momentum' ? 5 : 7);
  const slowSeries = calcEMA(prices, strategy === 'momentum' ? 12 : 18);
  const anchorSeries = calcEMA(prices, 34);
  const rsiSeries = calcRSI(prices, strategy === 'momentum' ? 9 : 14);
  const bbSeries = calcBollinger(prices, 20, 2);
  const macd = calcMACD(prices, 12, 26, 9);

  const last = prices.length - 1;
  const f = fastSeries[last];
  const fPrev = fastSeries[last - 1];
  const s = slowSeries[last];
  const sPrev = slowSeries[last - 1];
  const a = anchorSeries[last];
  const r = rsiSeries[last];
  const rPrev = rsiSeries[last - 1];
  const bb = bbSeries[last];
  const hist = macd.histogram[last];
  const histPrev = macd.histogram[last - 1];

  const avgMove = calcAverageTickMove(prices, 14);
  const trend = getTrend(f, s, avgMove);

  if (f === null || fPrev === null || s === null || r === null) {
    return {
      action: 'HOLD',
      confidence: 0,
      trend,
      regime,
      efficiency,
      reason: 'A calcular indicadores...',
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  const lastPrice = prices[last];
  const prevPrice = prices[last - 1];
  const prev2Price = prices[last - 2];
  const tickDelta = lastPrice - prevPrice;
  const bbWidth =
    bb.upper !== null && bb.lower !== null ? bb.upper - bb.lower : 0;

  if (strategy === 'muralha_institucional') {
    if (a === null || hist === null || histPrev === null || sPrev === null) {
      return {
        action: 'HOLD',
        confidence: 0,
        trend,
        regime,
        efficiency,
        reason: `A estabilizar filtros institucionais (${prices.length}/${requiredTicks})...`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    if (efficiency < 0.32) {
      return {
        action: 'HOLD',
        confidence: 28,
        trend,
        regime,
        efficiency,
        reason: `Mercado ruidoso bloqueado (ER ${(efficiency * 100).toFixed(0)}% · mín. 32%)`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    const minSpread = avgMove * 0.3;
    const upClean =
      f > s &&
      s > a &&
      f > fPrev &&
      s >= sPrev &&
      f - s >= minSpread &&
      hist > 0 &&
      hist >= histPrev &&
      r >= 52 &&
      r <= 67 &&
      lastPrice > f &&
      tickDelta > 0;

    const downClean =
      f < s &&
      s < a &&
      f < fPrev &&
      s <= sPrev &&
      s - f >= minSpread &&
      hist < 0 &&
      hist <= histPrev &&
      r <= 48 &&
      r >= 33 &&
      lastPrice < f &&
      tickDelta < 0;

    if (upClean) {
      const erBonus = efficiency >= 0.55 ? 8 : efficiency >= 0.42 ? 4 : 0;
      const rsiBonus = r >= 55 && r <= 63 ? 5 : 0;
      const conf = Math.min(93, Math.round(78 + erBonus + rsiBonus));
      return {
        action: 'CALL',
        confidence: conf,
        trend: 'Alta',
        regime,
        efficiency,
        reason: `4/4 filtros alta · ER ${(efficiency * 100).toFixed(0)}% · MACD+ · RSI ${r.toFixed(1)}`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    if (downClean) {
      const erBonus = efficiency >= 0.55 ? 8 : efficiency >= 0.42 ? 4 : 0;
      const rsiBonus = r <= 45 && r >= 37 ? 5 : 0;
      const conf = Math.min(93, Math.round(78 + erBonus + rsiBonus));
      return {
        action: 'PUT',
        confidence: conf,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: `4/4 filtros baixa · ER ${(efficiency * 100).toFixed(0)}% · MACD− · RSI ${r.toFixed(1)}`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    return {
      action: 'HOLD',
      confidence: 35,
      trend,
      regime,
      efficiency,
      reason: `A aguardar alinhamento 4/4 (ER ${(efficiency * 100).toFixed(0)}% · RSI ${r.toFixed(1)})`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'pullback_sniper') {
    if (a === null) {
      return {
        action: 'HOLD',
        confidence: 0,
        trend,
        regime,
        efficiency,
        reason: `A estabilizar tendência (${prices.length}/${requiredTicks})...`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    const nearFastPrev = Math.abs(prevPrice - fPrev) <= Math.max(avgMove * 2.0, 1e-8);
    const dippedBelowPrev = prevPrice <= fPrev && prev2Price >= prevPrice;
    const poppedAbovePrev = prevPrice >= fPrev && prev2Price <= prevPrice;
    const upRejection = lastPrice > f && lastPrice > prevPrice && tickDelta >= avgMove * 0.45;
    const downRejection = lastPrice < f && lastPrice < prevPrice && -tickDelta >= avgMove * 0.45;

    if (
      f > s &&
      s > a &&
      efficiency >= 0.25 &&
      (nearFastPrev || dippedBelowPrev) &&
      upRejection &&
      r >= 48 &&
      r <= 68 &&
      (rPrev === null || r >= rPrev)
    ) {
      const conf = Math.min(91, Math.round(73 + (efficiency >= 0.4 ? 8 : 3) + (dippedBelowPrev ? 5 : 0)));
      return {
        action: 'CALL',
        confidence: conf,
        trend: 'Alta',
        regime,
        efficiency,
        reason: `Reteste na EMA7 com rejeição de alta · ER ${(efficiency * 100).toFixed(0)}%`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    if (
      f < s &&
      s < a &&
      efficiency >= 0.25 &&
      (nearFastPrev || poppedAbovePrev) &&
      downRejection &&
      r <= 52 &&
      r >= 32 &&
      (rPrev === null || r <= rPrev)
    ) {
      const conf = Math.min(91, Math.round(73 + (efficiency >= 0.4 ? 8 : 3) + (poppedAbovePrev ? 5 : 0)));
      return {
        action: 'PUT',
        confidence: conf,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: `Reteste na EMA7 com rejeição de baixa · ER ${(efficiency * 100).toFixed(0)}%`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }

    return {
      action: 'HOLD',
      confidence: 34,
      trend,
      regime,
      efficiency,
      reason: `A aguardar reteste limpo na EMA7 (RSI ${r.toFixed(1)})`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'escudo_tendencia') {
    if (a === null) {
      return {
        action: 'HOLD',
        confidence: 0,
        trend,
        regime,
        efficiency,
        reason: `A estabilizar EMA34 (${prices.length}/${requiredTicks})...`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    if (efficiency < 0.22) {
      return {
        action: 'HOLD',
        confidence: 28,
        trend,
        regime,
        efficiency,
        reason: `Ruído lateral detetado (ER ${(efficiency * 100).toFixed(0)}%)`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    const minSpread = avgMove * 0.25;
    const isTrendingUp = f > s && s > a && f >= fPrev && f - s >= minSpread;
    const isTrendingDown = f < s && s < a && f <= fPrev && s - f >= minSpread;
    const pullbackToEma = Math.abs(prevPrice - fPrev) <= Math.max(avgMove * 2.2, 1e-8);

    if (isTrendingUp && r >= 50 && r <= 68 && lastPrice >= f && tickDelta >= 0) {
      const conf = Math.min(
        90,
        Math.round(70 + (pullbackToEma ? 8 : 0) + (r >= 54 && r <= 64 ? 5 : 0) + (efficiency >= 0.4 ? 4 : 0))
      );
      return {
        action: 'CALL',
        confidence: conf,
        trend: 'Alta',
        regime,
        efficiency,
        reason: `EMAs 7>18>34 · ER ${(efficiency * 100).toFixed(0)}% · RSI ${r.toFixed(1)}`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    if (isTrendingDown && r <= 50 && r >= 32 && lastPrice <= f && tickDelta <= 0) {
      const conf = Math.min(
        90,
        Math.round(70 + (pullbackToEma ? 8 : 0) + (r <= 46 && r >= 36 ? 5 : 0) + (efficiency >= 0.4 ? 4 : 0))
      );
      return {
        action: 'PUT',
        confidence: conf,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: `EMAs 7<18<34 · ER ${(efficiency * 100).toFixed(0)}% · RSI ${r.toFixed(1)}`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    return {
      action: 'HOLD',
      confidence: 35,
      trend,
      regime,
      efficiency,
      reason: `A aguardar alinhamento das EMAs 7/18/34 (RSI ${r.toFixed(1)})`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'pulso_bollinger') {
    const activeVolatility = bbWidth >= Math.max(avgMove * 3.0, 1e-8);
    if (bb.lower !== null && bb.upper !== null && bb.middle !== null && activeVolatility) {
      const touchedLower = prevPrice <= bb.lower || lastPrice <= bb.lower;
      const touchedUpper = prevPrice >= bb.upper || lastPrice >= bb.upper;
      const turningUp = lastPrice > prevPrice;
      const turningDown = lastPrice < prevPrice;

      if (touchedLower && r <= 36 && turningUp) {
        const conf = Math.min(89, Math.round(68 + Math.max(0, 36 - r) * 1.3));
        return {
          action: 'CALL',
          confidence: conf,
          trend,
          regime,
          efficiency,
          reason: `Rejeição na banda inferior + RSI ${r.toFixed(1)}`,
          emaFast: f,
          emaSlow: s,
          rsi: r,
          macdHist: hist,
          requiredTicks,
        };
      }
      if (touchedUpper && r >= 64 && turningDown) {
        const conf = Math.min(89, Math.round(68 + Math.max(0, r - 64) * 1.3));
        return {
          action: 'PUT',
          confidence: conf,
          trend,
          regime,
          efficiency,
          reason: `Rejeição na banda superior + RSI ${r.toFixed(1)}`,
          emaFast: f,
          emaSlow: s,
          rsi: r,
          macdHist: hist,
          requiredTicks,
        };
      }
    }
    return {
      action: 'HOLD',
      confidence: 30,
      trend,
      regime,
      efficiency,
      reason: activeVolatility
        ? `Preço dentro das bandas (RSI ${r.toFixed(1)})`
        : 'Bandas muito estreitas · mercado parado',
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'sniper_rompimento') {
    const windowSlice = prices.slice(last - 15, last);
    const rangeHigh = Math.max(...windowSlice);
    const rangeLow = Math.min(...windowSlice);
    const strongTick = Math.abs(tickDelta) >= avgMove * 0.9;

    if (lastPrice > rangeHigh && f >= s && r >= 52 && r <= 75 && strongTick) {
      const conf = Math.min(89, Math.round(69 + (r <= 68 ? 6 : 2) + (efficiency >= 0.35 ? 5 : 0)));
      return {
        action: 'CALL',
        confidence: conf,
        trend: 'Alta',
        regime,
        efficiency,
        reason: `Rompimento de máxima (15 ticks) com força`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    if (lastPrice < rangeLow && f <= s && r <= 48 && r >= 25 && strongTick) {
      const conf = Math.min(89, Math.round(69 + (r >= 32 ? 6 : 2) + (efficiency >= 0.35 ? 5 : 0)));
      return {
        action: 'PUT',
        confidence: conf,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: `Rompimento de mínima (15 ticks) com força`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    return {
      action: 'HOLD',
      confidence: 35,
      trend,
      regime,
      efficiency,
      reason: `Sem rompimento confirmado nos últimos 15 ticks`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'ema_rsi') {
    if (f > s && f >= fPrev && r >= 52 && r <= 72 && lastPrice >= f && efficiency >= 0.16) {
      const conf = Math.min(84, Math.round(64 + (r >= 55 && r <= 65 ? 9 : 4) + (efficiency >= 0.35 ? 4 : 0)));
      return {
        action: 'CALL',
        confidence: conf,
        trend: 'Alta',
        regime,
        efficiency,
        reason: `EMA7 > EMA18 · RSI ${r.toFixed(1)} · ER ${(efficiency * 100).toFixed(0)}%`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    if (f < s && f <= fPrev && r <= 48 && r >= 28 && lastPrice <= f && efficiency >= 0.16) {
      const conf = Math.min(84, Math.round(64 + (r <= 45 && r >= 35 ? 9 : 4) + (efficiency >= 0.35 ? 4 : 0)));
      return {
        action: 'PUT',
        confidence: conf,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: `EMA7 < EMA18 · RSI ${r.toFixed(1)} · ER ${(efficiency * 100).toFixed(0)}%`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    return {
      action: 'HOLD',
      confidence: 34,
      trend,
      regime,
      efficiency,
      reason:
        efficiency < 0.16
          ? `Mercado sem direção (ER ${(efficiency * 100).toFixed(0)}%)`
          : `Sem confluência (RSI ${r.toFixed(1)})`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  if (strategy === 'momentum') {
    const rising2 =
      prices[last] > prices[last - 1] && prices[last - 1] >= prices[last - 2];
    const falling2 =
      prices[last] < prices[last - 1] && prices[last - 1] <= prices[last - 2];
    const risingFast = prices[last] > prices[last - 1] && f > s && f >= fPrev;
    const fallingFast = prices[last] < prices[last - 1] && f < s && f <= fPrev;

    if ((rising2 || risingFast) && f >= s) {
      const conf = rising2 && f > s ? 74 : 62;
      return {
        action: 'CALL',
        confidence: r <= 78 ? conf : 56,
        trend: 'Alta',
        regime,
        efficiency,
        reason: rising2
          ? 'Impulso rápido de alta (EMAs 5/12)'
          : 'Tick de aceleração acima da EMA 12',
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    if ((falling2 || fallingFast) && f <= s) {
      const conf = falling2 && f < s ? 74 : 62;
      return {
        action: 'PUT',
        confidence: r >= 22 ? conf : 56,
        trend: 'Baixa',
        regime,
        efficiency,
        reason: falling2
          ? 'Impulso rápido de baixa (EMAs 5/12)'
          : 'Tick de aceleração abaixo da EMA 12',
        emaFast: f,
        emaSlow: s,
        rsi: r,
        macdHist: hist,
        requiredTicks,
      };
    }
    return {
      action: 'HOLD',
      confidence: 30,
      trend,
      regime,
      efficiency,
      reason: 'A aguardar impulso rápido de 2 ticks',
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }

  // rsi_reversal (Caçador de Extremos)
  if (r <= 26 && lastPrice > prevPrice) {
    const conf = Math.min(88, Math.round(67 + Math.max(0, 26 - r) * 1.5));
    return {
      action: 'CALL',
      confidence: conf,
      trend,
      regime,
      efficiency,
      reason: `Sobrevenda extrema (RSI ${r.toFixed(1)}) com repique`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }
  if (r >= 74 && lastPrice < prevPrice) {
    const conf = Math.min(88, Math.round(67 + Math.max(0, r - 74) * 1.5));
    return {
      action: 'PUT',
      confidence: conf,
      trend,
      regime,
      efficiency,
      reason: `Sobrecompra extrema (RSI ${r.toFixed(1)}) com rejeição`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
      macdHist: hist,
      requiredTicks,
    };
  }
  return {
    action: 'HOLD',
    confidence: 25,
    trend,
    regime,
    efficiency,
    reason: `RSI neutro (${r.toFixed(1)}) · aguarda ≤26 ou ≥74`,
    emaFast: f,
    emaSlow: s,
    rsi: r,
    macdHist: hist,
    requiredTicks,
  };
}

export function evaluateDerivSignal(
  prices: number[],
  strategy: DerivStrategyMode
): DerivSignalResult {
  if (strategy !== 'auto_consenso') {
    return evaluateCoreStrategy(prices, strategy);
  }

  const requiredTicks = 35;
  const { regime, efficiency } = detectMarketRegime(prices);
  if (prices.length < requiredTicks) {
    return {
      action: 'HOLD',
      confidence: 0,
      trend: 'Lateral',
      regime,
      efficiency,
      reason: `A recolher ticks para Consenso (${prices.length}/${requiredTicks})...`,
      emaFast: null,
      emaSlow: null,
      rsi: null,
      macdHist: null,
      votesCall: 0,
      votesPut: 0,
      totalEngines: 5,
      requiredTicks,
    };
  }

  const panel: Array<{
    key: Exclude<DerivStrategyMode, 'auto_consenso'>;
    shortName: string;
  }> = [
    { key: 'muralha_institucional', shortName: 'Muralha' },
    { key: 'pullback_sniper', shortName: 'Reteste' },
    { key: 'escudo_tendencia', shortName: 'Escudo' },
    { key: 'pulso_bollinger', shortName: 'Bollinger' },
    { key: 'sniper_rompimento', shortName: 'Sniper' },
  ];

  const results = panel.map((p) => ({
    ...p,
    res: evaluateCoreStrategy(prices, p.key),
  }));

  const calls = results.filter((r) => r.res.action === 'CALL');
  const puts = results.filter((r) => r.res.action === 'PUT');
  const base = results[0].res;
  const minVotesRequired = efficiency >= 0.34 ? 2 : 3;

  if (calls.length >= minVotesRequired && puts.length === 0) {
    const confidence = Math.min(95, 62 + calls.length * 8 + (efficiency >= 0.42 ? 4 : 0));
    return {
      action: 'CALL',
      confidence,
      trend: base.trend,
      regime,
      efficiency,
      reason: `Consenso ${calls.length}/5 CALL (${calls.map((c) => c.shortName).join(' + ')})`,
      emaFast: base.emaFast,
      emaSlow: base.emaSlow,
      rsi: base.rsi,
      macdHist: base.macdHist,
      votesCall: calls.length,
      votesPut: 0,
      totalEngines: 5,
      requiredTicks,
    };
  }

  if (puts.length >= minVotesRequired && calls.length === 0) {
    const confidence = Math.min(95, 62 + puts.length * 8 + (efficiency >= 0.42 ? 4 : 0));
    return {
      action: 'PUT',
      confidence,
      trend: base.trend,
      regime,
      efficiency,
      reason: `Consenso ${puts.length}/5 PUT (${puts.map((p) => p.shortName).join(' + ')})`,
      emaFast: base.emaFast,
      emaSlow: base.emaSlow,
      rsi: base.rsi,
      macdHist: base.macdHist,
      votesCall: 0,
      votesPut: puts.length,
      totalEngines: 5,
      requiredTicks,
    };
  }

  return {
    action: 'HOLD',
    confidence: 35,
    trend: base.trend,
    regime,
    efficiency,
    reason: `A aguardar consenso (${calls.length} CALL · ${puts.length} PUT · mín. ${minVotesRequired}/5 sem oposição)`,
    emaFast: base.emaFast,
    emaSlow: base.emaSlow,
    rsi: base.rsi,
    macdHist: base.macdHist,
    votesCall: calls.length,
    votesPut: puts.length,
    totalEngines: 5,
    requiredTicks,
  };
}

/**
 * Evaluates every Deriv strategy across the live tick buffer using non-overlapping
 * simulated entries with zero look-ahead bias so users see real recent accuracy.
 */
export function rankDerivStrategies(
  prices: number[],
  durationTicks = 5
): DerivStrategyLiveStat[] {
  const step = Math.max(1, Math.min(10, Math.floor(durationTicks) || 5));
  if (prices.length < 40) {
    return DERIV_STRATEGIES.map((s) => ({
      id: s.id,
      name: s.name,
      wins: 0,
      losses: 0,
      total: 0,
      winRatePct: null,
    }));
  }

  const stats: DerivStrategyLiveStat[] = DERIV_STRATEGIES.map((meta) => {
    let wins = 0;
    let losses = 0;
    let i = 35;
    while (i + step < prices.length) {
      const slice = prices.slice(0, i + 1);
      const sig = evaluateDerivSignal(slice, meta.id);
      if (sig.action === 'CALL' || sig.action === 'PUT') {
        const entry = prices[i];
        const exit = prices[i + step];
        const won = sig.action === 'CALL' ? exit > entry : exit < entry;
        if (won) wins += 1;
        else losses += 1;
        i += step; // Non-overlapping trade window
      } else {
        i += 1;
      }
    }
    const total = wins + losses;
    return {
      id: meta.id,
      name: meta.name,
      wins,
      losses,
      total,
      winRatePct: total >= 2 ? Number(((wins / total) * 100).toFixed(1)) : null,
    };
  });

  return stats.sort((a, b) => {
    const aRate = a.winRatePct ?? -1;
    const bRate = b.winRatePct ?? -1;
    if (bRate !== aRate) return bRate - aRate;
    return b.total - a.total;
  });
}

export function computeNextDerivStake(
  baseStake: number,
  lossStreak: number,
  config: Pick<DerivBotConfig, 'martingaleEnabled' | 'martingaleMultiplier' | 'martingaleMaxSteps'>
): number {
  const safeBase = Math.max(0.35, Number.isFinite(baseStake) ? baseStake : 1);
  if (!config.martingaleEnabled || lossStreak <= 0) {
    return Number(safeBase.toFixed(2));
  }
  const steps = Math.min(Math.max(0, lossStreak), Math.max(0, Math.min(4, config.martingaleMaxSteps)));
  const mult = Math.max(1.1, Math.min(3, config.martingaleMultiplier));
  const raw = safeBase * Math.pow(mult, steps);
  return Number(Math.max(0.35, raw).toFixed(2));
}

export function computeMartingalePlan(
  baseStake: number,
  config: Pick<DerivBotConfig, 'martingaleEnabled' | 'martingaleMultiplier' | 'martingaleMaxSteps'>
): { steps: number[]; totalExposure: number } {
  const maxSteps = config.martingaleEnabled
    ? Math.max(0, Math.min(4, config.martingaleMaxSteps))
    : 0;
  const steps: number[] = [];
  let total = 0;
  for (let i = 0; i <= maxSteps; i += 1) {
    const val = computeNextDerivStake(baseStake, i, config);
    steps.push(val);
    total += val;
  }
  return {
    steps,
    totalExposure: Number(total.toFixed(2)),
  };
}
