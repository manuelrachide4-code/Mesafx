import { getPairSpec } from './constants';
import {
  AccountState,
  CurrencyCode,
  OpenPosition,
  OrderSide,
  PairSymbol,
  RiskConfig,
} from '../types/forex';

/**
 * Returns the approximate USD value of 1 pip for 1 standard lot (100,000 units).
 */
export function getPipValuePerLotUsd(pair: PairSymbol, price: number): number {
  const spec = getPairSpec(pair);
  const rawPipValue = spec.contractSize * spec.pipSize;
  if (spec.quote === 'USD') {
    return rawPipValue; // $10 per pip per lot
  }
  if (spec.base === 'USD') {
    return price > 0 ? rawPipValue / price : 0;
  }
  // Cross pair approximation (e.g. EUR/JPY -> quote is JPY)
  if (spec.quote === 'JPY') {
    // approximate USD/JPY ~ 151.45 using current EUR/JPY / 1.084
    const usdJpyApprox = Math.max(80, price / 1.084);
    return rawPipValue / usdJpyApprox;
  }
  return rawPipValue / Math.max(0.5, price);
}

export function calculateLotSize(params: {
  pair: PairSymbol;
  price: number;
  balanceUsd: number;
  riskPct: number;
  stopLossPips: number;
  minLot?: number;
  maxLot?: number;
}): {
  lots: number;
  riskUsd: number;
  pipValuePerLot: number;
  pipValuePosition: number;
} {
  const {
    pair,
    price,
    balanceUsd,
    riskPct,
    stopLossPips,
    minLot = 0.01,
    maxLot = 50,
  } = params;

  const pipValuePerLot = getPipValuePerLotUsd(pair, price);
  const safeBalance = Math.max(0, balanceUsd);
  const safeRiskPct = Math.max(0, riskPct);
  const targetRiskUsd = (safeBalance * safeRiskPct) / 100;

  if (stopLossPips <= 0 || pipValuePerLot <= 0 || targetRiskUsd <= 0) {
    return {
      lots: minLot,
      riskUsd: Number((stopLossPips * pipValuePerLot * minLot).toFixed(2)),
      pipValuePerLot: Number(pipValuePerLot.toFixed(2)),
      pipValuePosition: Number((pipValuePerLot * minLot).toFixed(2)),
    };
  }

  const rawLots = targetRiskUsd / (stopLossPips * pipValuePerLot);
  const stepped = Math.floor(rawLots * 100) / 100;
  const lots = Math.max(minLot, Math.min(maxLot, stepped));
  const actualRiskUsd = lots * stopLossPips * pipValuePerLot;

  return {
    lots: Number(lots.toFixed(2)),
    riskUsd: Number(actualRiskUsd.toFixed(2)),
    pipValuePerLot: Number(pipValuePerLot.toFixed(2)),
    pipValuePosition: Number((pipValuePerLot * lots).toFixed(2)),
  };
}

export function calculateMarginUsd(
  pair: PairSymbol,
  lots: number,
  price: number,
  leverage: number
): number {
  const spec = getPairSpec(pair);
  const safeLev = Math.max(1, leverage);
  const notionalBase = lots * spec.contractSize;
  let notionalUsd = notionalBase;
  if (spec.base === 'USD') {
    notionalUsd = notionalBase;
  } else if (spec.quote === 'USD') {
    notionalUsd = notionalBase * price;
  } else {
    notionalUsd = notionalBase * 1.084;
  }
  return Number((notionalUsd / safeLev).toFixed(2));
}

export function calculatePipsDiff(
  pair: PairSymbol,
  side: OrderSide,
  entryPrice: number,
  exitPrice: number
): number {
  const spec = getPairSpec(pair);
  const diff = side === 'BUY' ? exitPrice - entryPrice : entryPrice - exitPrice;
  return Number((diff / spec.pipSize).toFixed(1));
}

export function calculateUnrealizedPnL(
  pair: PairSymbol,
  side: OrderSide,
  lots: number,
  entryPrice: number,
  currentPrice: number
): { pips: number; pnlUsd: number } {
  const pips = calculatePipsDiff(pair, side, entryPrice, currentPrice);
  const pipValuePerLot = getPipValuePerLotUsd(pair, currentPrice);
  const pnlUsd = Number((pips * pipValuePerLot * lots).toFixed(2));
  return { pips, pnlUsd };
}

export function calculateCurrencyExposure(
  positions: OpenPosition[]
): Record<CurrencyCode, number> {
  const exposure: Record<CurrencyCode, number> = {};

  for (const pos of positions) {
    const spec = getPairSpec(pos.pair);
    const sign = pos.side === 'BUY' ? 1 : -1;
    exposure[spec.base] = Number(((exposure[spec.base] ?? 0) + sign * pos.lots).toFixed(2));
    exposure[spec.quote] = Number(((exposure[spec.quote] ?? 0) - sign * pos.lots).toFixed(2));
  }
  return exposure;
}

export interface GuardrailCheck {
  allowed: boolean;
  reason?: string;
}

export function checkRiskGuardrails(params: {
  pair: PairSymbol;
  spreadPips: number;
  positions: OpenPosition[];
  equity: number;
  account: AccountState;
  risk: RiskConfig;
  ignoreDuplicatePair?: boolean;
}): GuardrailCheck {
  const { pair, spreadPips, positions, equity, account, risk, ignoreDuplicatePair } = params;

  const dailyLossPct =
    account.dayStartBalance > 0
      ? ((account.dayStartBalance - equity) / account.dayStartBalance) * 100
      : 0;
  if (dailyLossPct >= risk.maxDailyLossPct) {
    return {
      allowed: false,
      reason: `Limite de perda diária atingido (${dailyLossPct.toFixed(2)}% ≥ ${risk.maxDailyLossPct.toFixed(1)}%)`,
    };
  }

  const drawdownPct =
    account.peakEquity > 0
      ? ((account.peakEquity - equity) / account.peakEquity) * 100
      : 0;
  if (drawdownPct >= risk.maxDrawdownPct) {
    return {
      allowed: false,
      reason: `Drawdown máximo atingido (${drawdownPct.toFixed(2)}% ≥ ${risk.maxDrawdownPct.toFixed(1)}%)`,
    };
  }

  if (spreadPips > risk.maxSpreadPips) {
    return {
      allowed: false,
      reason: `Spread de ${pair} (${spreadPips} pips) acima do limite global (${risk.maxSpreadPips})`,
    };
  }

  if (positions.length >= risk.maxOpenPositions) {
    return {
      allowed: false,
      reason: `Máximo de posições abertas atingido (${positions.length}/${risk.maxOpenPositions})`,
    };
  }

  if (!ignoreDuplicatePair && positions.some((p) => p.pair === pair)) {
    return {
      allowed: false,
      reason: `Já existe posição aberta em ${pair}`,
    };
  }

  const spec = getPairSpec(pair);
  const baseCount = positions.filter((p) => {
    const ps = getPairSpec(p.pair);
    return ps.base === spec.base || ps.quote === spec.base;
  }).length;
  const quoteCount = positions.filter((p) => {
    const ps = getPairSpec(p.pair);
    return ps.base === spec.quote || ps.quote === spec.quote;
  }).length;

  if (baseCount >= risk.maxPositionsPerCurrency) {
    return {
      allowed: false,
      reason: `Limite de exposição em ${spec.base} atingido (${baseCount}/${risk.maxPositionsPerCurrency})`,
    };
  }
  if (quoteCount >= risk.maxPositionsPerCurrency) {
    return {
      allowed: false,
      reason: `Limite de exposição em ${spec.quote} atingido (${quoteCount}/${risk.maxPositionsPerCurrency})`,
    };
  }

  return { allowed: true };
}
