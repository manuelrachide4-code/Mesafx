import { getPairSpec } from './constants';
import { roundPrice } from './marketSim';
import {
  calculateLotSize,
  calculatePipsDiff,
  calculateUnrealizedPnL,
  getPipValuePerLotUsd,
} from './risk';
import { evaluateAtBar, precomputeIndicators } from './strategies';
import {
  BacktestConfig,
  BacktestMetrics,
  BacktestResult,
  Candle,
  ClosedTrade,
  EquityPoint,
  OptimizationCell,
  OptimizationResult,
  OrderSide,
  StrategyConfig,
  StrategyParams,
} from '../types/forex';

interface SimPosition {
  id: string;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  stopLoss: number;
  initialStopLoss: number;
  takeProfit: number;
  openTime: number;
  openBar: number;
  commissionUsd: number;
  breakEvenMoved: boolean;
  entryReason: string;
}

function computeMetrics(
  trades: ClosedTrade[],
  equityCurve: EquityPoint[],
  initialCapital: number,
  barDurations: number[]
): BacktestMetrics {
  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.netPnlUsd > 0);
  const losingTrades = trades.filter((t) => t.netPnlUsd <= 0);
  const wins = winningTrades.length;
  const losses = losingTrades.length;

  const grossProfitUsd = winningTrades.reduce((s, t) => s + t.netPnlUsd, 0);
  const grossLossUsd = Math.abs(losingTrades.reduce((s, t) => s + t.netPnlUsd, 0));
  const netProfitUsd = trades.reduce((s, t) => s + t.netPnlUsd, 0);
  const totalCommissionUsd = trades.reduce((s, t) => s + t.commissionUsd, 0);

  const winRatePct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor =
    grossLossUsd > 0 ? grossProfitUsd / grossLossUsd : grossProfitUsd > 0 ? 9.99 : 0;

  const avgWinUsd = wins > 0 ? grossProfitUsd / wins : 0;
  const avgLossUsd = losses > 0 ? grossLossUsd / losses : 0;
  const avgRR = avgLossUsd > 0 ? avgWinUsd / avgLossUsd : avgWinUsd > 0 ? 3 : 0;
  const expectancyUsd = totalTrades > 0 ? netProfitUsd / totalTrades : 0;

  let peak = initialCapital;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;
  for (const pt of equityCurve) {
    if (pt.equity > peak) peak = pt.equity;
    const ddUsd = peak - pt.equity;
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
  }

  let curWins = 0;
  let curLosses = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  for (const t of trades) {
    if (t.netPnlUsd > 0) {
      curWins += 1;
      curLosses = 0;
      if (curWins > maxConsecutiveWins) maxConsecutiveWins = curWins;
    } else {
      curLosses += 1;
      curWins = 0;
      if (curLosses > maxConsecutiveLosses) maxConsecutiveLosses = curLosses;
    }
  }

  // Annualized Sharpe from trade returns
  let sharpeRatio = 0;
  if (trades.length >= 2) {
    const returns = trades.map((t) => t.netPnlUsd / initialCapital);
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance =
      returns.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (returns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-8) {
      sharpeRatio = (mean / std) * Math.sqrt(Math.min(252, trades.length * 4));
    }
  }

  const avgDurationBars =
    barDurations.length > 0
      ? barDurations.reduce((s, d) => s + d, 0) / barDurations.length
      : 0;

  return {
    totalTrades,
    wins,
    losses,
    winRatePct: Number(winRatePct.toFixed(1)),
    netProfitUsd: Number(netProfitUsd.toFixed(2)),
    netProfitPct: Number(((netProfitUsd / Math.max(1, initialCapital)) * 100).toFixed(2)),
    grossProfitUsd: Number(grossProfitUsd.toFixed(2)),
    grossLossUsd: Number(grossLossUsd.toFixed(2)),
    profitFactor: Number(Math.min(99.9, profitFactor).toFixed(2)),
    expectancyUsd: Number(expectancyUsd.toFixed(2)),
    avgWinUsd: Number(avgWinUsd.toFixed(2)),
    avgLossUsd: Number(avgLossUsd.toFixed(2)),
    avgRR: Number(avgRR.toFixed(2)),
    maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgDurationBars: Number(avgDurationBars.toFixed(1)),
    totalCommissionUsd: Number(totalCommissionUsd.toFixed(2)),
  };
}

export function runBacktest(
  strategy: StrategyConfig,
  config: BacktestConfig,
  candles: Candle[]
): BacktestResult {
  const spec = getPairSpec(config.pair);
  const ind = precomputeIndicators(candles, strategy);
  const spreadPrice = config.spreadPips * spec.pipSize;
  const slipPrice = config.slippagePips * spec.pipSize;

  let balance = config.initialCapital;
  let peakEquity = config.initialCapital;
  let pos: SimPosition | null = null;
  let tradeSeq = 1;

  const trades: ClosedTrade[] = [];
  const barDurations: number[] = [];
  const equityCurve: EquityPoint[] = [];

  const benchmarkStart = candles[0]?.close || spec.seedPrice;

  const closePos = (
    p: SimPosition,
    rawExitPrice: number,
    closeTime: number,
    barIdx: number,
    reason: ClosedTrade['exitReason']
  ) => {
    const exitPrice = roundPrice(rawExitPrice, spec.decimals);
    const pips = calculatePipsDiff(config.pair, p.side, p.entryPrice, exitPrice);
    const pipVal = getPipValuePerLotUsd(config.pair, exitPrice);
    const grossPnlUsd = Number((pips * pipVal * p.lots).toFixed(2));
    const netPnlUsd = Number((grossPnlUsd - p.commissionUsd).toFixed(2));
    const initialRiskPips = Math.max(
      1,
      Math.abs(p.entryPrice - p.initialStopLoss) / spec.pipSize
    );
    const rMultiple = Number((pips / initialRiskPips).toFixed(2));

    balance = Number((balance + netPnlUsd).toFixed(2));
    barDurations.push(Math.max(1, barIdx - p.openBar));
    trades.push({
      id: p.id,
      pair: config.pair,
      side: p.side,
      lots: p.lots,
      entryPrice: p.entryPrice,
      exitPrice,
      stopLoss: p.stopLoss,
      takeProfit: p.takeProfit,
      openTime: p.openTime,
      closeTime,
      strategyId: strategy.id,
      strategyName: strategy.name,
      pips,
      grossPnlUsd,
      commissionUsd: p.commissionUsd,
      swapUsd: 0,
      netPnlUsd,
      rMultiple,
      exitReason: reason,
      entryReason: p.entryReason,
    });
  };

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];

    // 1. Check active position intrabar SL / TP
    if (pos) {
      let exitPrice: number | null = null;
      let reason: ClosedTrade['exitReason'] | null = null;

      if (pos.side === 'BUY') {
        if (c.low <= pos.stopLoss) {
          exitPrice = pos.stopLoss - slipPrice;
          reason = pos.breakEvenMoved ? 'Break-Even' : 'Stop Loss';
        } else if (c.high >= pos.takeProfit) {
          exitPrice = pos.takeProfit;
          reason = 'Take Profit';
        }
      } else {
        if (c.high + spreadPrice >= pos.stopLoss) {
          exitPrice = pos.stopLoss + slipPrice;
          reason = pos.breakEvenMoved ? 'Break-Even' : 'Stop Loss';
        } else if (c.low + spreadPrice <= pos.takeProfit) {
          exitPrice = pos.takeProfit;
          reason = 'Take Profit';
        }
      }

      if (exitPrice !== null && reason !== null) {
        closePos(pos, exitPrice, c.time, i, reason);
        pos = null;
      } else {
        // Auto Break-Even at 1.0R
        const initDist = Math.abs(pos.entryPrice - pos.initialStopLoss);
        if (!pos.breakEvenMoved && initDist > 0) {
          if (pos.side === 'BUY' && c.high >= pos.entryPrice + initDist) {
            pos.stopLoss = pos.entryPrice + spec.pipSize * 0.5;
            pos.breakEvenMoved = true;
          } else if (pos.side === 'SELL' && c.low <= pos.entryPrice - initDist) {
            pos.stopLoss = pos.entryPrice - spec.pipSize * 0.5;
            pos.breakEvenMoved = true;
          }
        }
      }
    }

    // 2. Evaluate strategy signal on candle close
    const evalCandleStrategy: StrategyConfig = {
      ...strategy,
      params: {
        ...strategy.params,
        maxSpreadPips: Math.max(strategy.params.maxSpreadPips, config.spreadPips + 2),
      },
    };
    const sig = evaluateAtBar(candles, i, config.pair, evalCandleStrategy, ind);

    if (pos && sig.action !== 'HOLD' && sig.action !== pos.side) {
      const oppExit =
        pos.side === 'BUY' ? c.close - slipPrice : c.close + spreadPrice + slipPrice;
      closePos(pos, oppExit, c.time, i, 'Sinal Oposto');
      pos = null;
    }

    if (!pos && sig.action !== 'HOLD' && i < candles.length - 1) {
      const entry: number =
        sig.action === 'BUY'
          ? roundPrice(c.close + spreadPrice / 2 + slipPrice, spec.decimals)
          : roundPrice(c.close - spreadPrice / 2 - slipPrice, spec.decimals);

      const sizing = calculateLotSize({
        pair: config.pair,
        price: entry,
        balanceUsd: balance,
        riskPct: config.riskPct * strategy.riskMultiplier,
        stopLossPips: sig.stopLossPips,
      });

      const slDist = sig.stopLossPips * spec.pipSize;
      const tpDist = sig.takeProfitPips * spec.pipSize;
      const stopLoss = roundPrice(
        sig.action === 'BUY' ? entry - slDist : entry + slDist,
        spec.decimals
      );
      const takeProfit = roundPrice(
        sig.action === 'BUY' ? entry + tpDist : entry - tpDist,
        spec.decimals
      );

      pos = {
        id: `bt-${tradeSeq++}`,
        side: sig.action,
        lots: sizing.lots,
        entryPrice: entry,
        stopLoss,
        initialStopLoss: stopLoss,
        takeProfit,
        openTime: c.time,
        openBar: i,
        commissionUsd: Number((sizing.lots * config.commissionPerLot).toFixed(2)),
        breakEvenMoved: false,
        entryReason: sig.reason,
      };
    }

    // 3. Record equity curve point
    let unrealized = 0;
    if (pos) {
      const mark = pos.side === 'BUY' ? c.close : c.close + spreadPrice;
      unrealized = calculateUnrealizedPnL(
        config.pair,
        pos.side,
        pos.lots,
        pos.entryPrice,
        mark
      ).pnlUsd;
    }
    const equity = Number((balance + unrealized).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;
    const drawdownPct =
      peakEquity > 0 ? Number((((peakEquity - equity) / peakEquity) * 100).toFixed(2)) : 0;
    const benchmark = Number(
      (config.initialCapital * (c.close / benchmarkStart)).toFixed(2)
    );

    equityCurve.push({
      time: c.time,
      equity,
      balance,
      benchmark,
      drawdownPct,
    });
  }

  // Close open position at end of backtest
  if (pos && candles.length > 0) {
    const last = candles[candles.length - 1];
    closePos(pos, last.close, last.time, candles.length - 1, 'Fim do Backtest');
    equityCurve[equityCurve.length - 1].balance = balance;
    equityCurve[equityCurve.length - 1].equity = balance;
  }

  const metrics = computeMetrics(
    trades,
    equityCurve,
    config.initialCapital,
    barDurations
  );

  return {
    config,
    strategyName: strategy.name,
    metrics,
    equityCurve,
    trades,
    candles,
  };
}

export function runOptimization(
  strategy: StrategyConfig,
  config: BacktestConfig,
  candles: Candle[]
): OptimizationResult {
  let fastKey: keyof StrategyParams = 'emaFast';
  let slowKey: keyof StrategyParams = 'emaSlow';
  let fastLabel = 'EMA Rápida';
  let slowLabel = 'EMA Lenta';
  let fastValues = [6, 9, 12, 15];
  let slowValues = [18, 24, 30, 38];

  if (strategy.archetype === 'bollinger_rsi') {
    fastKey = 'rsiOversold';
    slowKey = 'rsiOverbought';
    fastLabel = 'RSI Sobrevenda';
    slowLabel = 'RSI Sobrecompra';
    fastValues = [25, 30, 35, 40];
    slowValues = [60, 65, 70, 75];
  } else if (strategy.archetype === 'session_breakout') {
    fastKey = 'breakoutLookback';
    slowKey = 'atrTakeMult';
    fastLabel = 'Janela Rompimento';
    slowLabel = 'Alvo ATR (x)';
    fastValues = [12, 16, 20, 26];
    slowValues = [2.2, 2.8, 3.4, 4.0];
  }

  const cells: OptimizationCell[] = [];
  for (const fv of fastValues) {
    for (const sv of slowValues) {
      const modStrategy: StrategyConfig = {
        ...strategy,
        params: {
          ...strategy.params,
          [fastKey]: fv,
          [slowKey]: sv,
        },
      };
      const res = runBacktest(modStrategy, config, candles);
      cells.push({
        fastParam: fv,
        slowParam: sv,
        netProfitPct: res.metrics.netProfitPct,
        profitFactor: res.metrics.profitFactor,
        winRatePct: res.metrics.winRatePct,
        maxDrawdownPct: res.metrics.maxDrawdownPct,
        sharpeRatio: res.metrics.sharpeRatio,
        trades: res.metrics.totalTrades,
      });
    }
  }

  const bestCell = [...cells].sort((a, b) => {
    const scoreA = a.trades >= 3 ? a.sharpeRatio * 10 + a.netProfitPct : -999;
    const scoreB = b.trades >= 3 ? b.sharpeRatio * 10 + b.netProfitPct : -999;
    return scoreB - scoreA;
  })[0];

  return {
    fastLabel,
    slowLabel,
    fastKey,
    slowKey,
    fastValues,
    slowValues,
    cells,
    bestCell,
  };
}
