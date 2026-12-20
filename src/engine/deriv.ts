import { calcEMA, calcRSI } from './indicators';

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
  { symbol: '1HZ10V', label: 'Volatility 10 (1s)', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ25V', label: 'Volatility 25 (1s)', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s)', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', group: 'Sintéticos 24/7', decimals: 2, minDurationTicks: 5 },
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

export type DerivStrategyMode = 'ema_rsi' | 'momentum' | 'rsi_reversal';
export type DerivContractType = 'CALL' | 'PUT';
export type DerivDurationUnit = 't' | 'm';

export interface DerivSignalResult {
  action: DerivContractType | 'HOLD';
  reason: string;
  emaFast: number | null;
  emaSlow: number | null;
  rsi: number | null;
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
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
}

export const DEFAULT_DERIV_CONFIG: DerivBotConfig = {
  symbol: 'R_100',
  strategy: 'ema_rsi',
  stake: 1,
  duration: 5,
  durationUnit: 't',
  takeProfitSession: 15,
  stopLossSession: 10,
  cooldownSeconds: 4,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  martingaleMaxSteps: 2,
};

export function evaluateDerivSignal(
  prices: number[],
  strategy: DerivStrategyMode
): DerivSignalResult {
  if (prices.length < 25) {
    return {
      action: 'HOLD',
      reason: `A recolher ticks (${prices.length}/25)...`,
      emaFast: null,
      emaSlow: null,
      rsi: null,
    };
  }

  const fastSeries = calcEMA(prices, 7);
  const slowSeries = calcEMA(prices, 18);
  const rsiSeries = calcRSI(prices, 14);
  const last = prices.length - 1;
  const f = fastSeries[last];
  const fPrev = fastSeries[last - 1];
  const s = slowSeries[last];
  const r = rsiSeries[last];

  if (f === null || fPrev === null || s === null || r === null) {
    return {
      action: 'HOLD',
      reason: 'A calcular indicadores...',
      emaFast: f,
      emaSlow: s,
      rsi: r,
    };
  }

  const lastPrice = prices[last];
  const prevPrice = prices[last - 1];
  const rising3 =
    prices[last] > prices[last - 1] &&
    prices[last - 1] > prices[last - 2] &&
    prices[last - 2] > prices[last - 3];
  const falling3 =
    prices[last] < prices[last - 1] &&
    prices[last - 1] < prices[last - 2] &&
    prices[last - 2] < prices[last - 3];

  if (strategy === 'ema_rsi') {
    if (f > s && f >= fPrev && r >= 52 && r <= 72 && lastPrice >= f) {
      return {
        action: 'CALL',
        reason: `EMA7 > EMA18 · RSI ${r.toFixed(1)} em força de alta`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
      };
    }
    if (f < s && f <= fPrev && r <= 48 && r >= 28 && lastPrice <= f) {
      return {
        action: 'PUT',
        reason: `EMA7 < EMA18 · RSI ${r.toFixed(1)} em força de baixa`,
        emaFast: f,
        emaSlow: s,
        rsi: r,
      };
    }
    return {
      action: 'HOLD',
      reason: `Sem confluência (RSI ${r.toFixed(1)})`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
    };
  }

  if (strategy === 'momentum') {
    if (rising3 && f > s) {
      return {
        action: 'CALL',
        reason: '3 ticks seguidos em alta acima da EMA18',
        emaFast: f,
        emaSlow: s,
        rsi: r,
      };
    }
    if (falling3 && f < s) {
      return {
        action: 'PUT',
        reason: '3 ticks seguidos em baixa abaixo da EMA18',
        emaFast: f,
        emaSlow: s,
        rsi: r,
      };
    }
    return {
      action: 'HOLD',
      reason: 'A aguardar sequência direcional de 3 ticks',
      emaFast: f,
      emaSlow: s,
      rsi: r,
    };
  }

  // rsi_reversal
  if (r <= 30 && lastPrice > prevPrice) {
    return {
      action: 'CALL',
      reason: `Sobrevenda (RSI ${r.toFixed(1)}) com repique`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
    };
  }
  if (r >= 70 && lastPrice < prevPrice) {
    return {
      action: 'PUT',
      reason: `Sobrecompra (RSI ${r.toFixed(1)}) com rejeição`,
      emaFast: f,
      emaSlow: s,
      rsi: r,
    };
  }
  return {
    action: 'HOLD',
    reason: `RSI neutro (${r.toFixed(1)}) · aguarda ≤30 ou ≥70`,
    emaFast: f,
    emaSlow: s,
    rsi: r,
  };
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
