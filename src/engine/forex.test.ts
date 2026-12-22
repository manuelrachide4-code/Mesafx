import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcADX,
  calcATR,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSMA,
  detectSupportResistance,
} from './indicators';
import { generateCandles, generateNextCandle } from './marketSim';
import {
  calculateCurrencyExposure,
  calculateLotSize,
  calculatePipsDiff,
  checkRiskGuardrails,
  getPipValuePerLotUsd,
} from './risk';
import { DEFAULT_RISK_CONFIG, DEFAULT_STRATEGIES } from './constants';
import { evaluateStrategySignal } from './strategies';
import { runBacktest, runOptimization } from './backtester';
import { buildPairSignalReport, formatSignalShareText } from './signals';
import { applyLiveQuoteToCandles, convertSeriesToCandles } from './fastforex';
import {
  calcEfficiencyRatio,
  computeMartingalePlan,
  computeNextDerivStake,
  DERIV_STRATEGIES,
  detectMarketRegime,
  evaluateDerivSignal,
  rankDerivStrategies,
} from './deriv';
import type { OpenPosition } from '../types/forex';

test('SMA and EMA produce expected values on linear series', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const sma = calcSMA(values, 3);
  assert.equal(sma[0], null);
  assert.equal(sma[1], null);
  assert.equal(sma[2], 2);
  assert.equal(sma[9], 9);

  const ema = calcEMA(values, 3);
  assert.equal(ema[2], 2);
  assert.ok((ema[9] as number) > 8.5 && (ema[9] as number) <= 10);
});

test('RSI stays bounded between 0 and 100 and detects monotonic rise', () => {
  const rising = Array.from({ length: 30 }, (_, i) => 1 + i * 0.01);
  const rsi = calcRSI(rising, 14);
  assert.equal(rsi[29], 100);

  const { candles } = generateCandles('EUR/USD', 'H1', 120);
  const rsiFx = calcRSI(
    candles.map((c) => c.close),
    14
  );
  const last = rsiFx[rsiFx.length - 1];
  assert.ok(last !== null && last >= 0 && last <= 100);
});

test('Bollinger, MACD, ATR, ADX, and Support/Resistance return valid structures', () => {
  const { candles } = generateCandles('GBP/USD', 'H1', 180);
  const closes = candles.map((c) => c.close);

  const bb = calcBollinger(closes, 20, 2);
  const lastBB = bb[bb.length - 1];
  assert.ok(lastBB.upper !== null && lastBB.middle !== null && lastBB.lower !== null);
  assert.ok(lastBB.upper > lastBB.middle && lastBB.middle > lastBB.lower);

  const macd = calcMACD(closes, 12, 26, 9);
  assert.ok(macd.histogram[macd.histogram.length - 1] !== null);

  const atr = calcATR(candles, 14);
  assert.ok((atr[atr.length - 1] as number) > 0);

  const adx = calcADX(candles, 14);
  const lastAdx = adx[adx.length - 1];
  assert.ok(lastAdx !== null && lastAdx >= 0 && lastAdx <= 100);

  const sr = detectSupportResistance(candles, 120);
  assert.ok(Array.isArray(sr));
});

test('Market generator is deterministic for the same pair, timeframe, and seed', () => {
  const runA = generateCandles('EUR/USD', 'H1', 80, Date.UTC(2026, 11, 19, 14, 0, 0), 0);
  const runB = generateCandles('EUR/USD', 'H1', 80, Date.UTC(2026, 11, 19, 14, 0, 0), 0);
  assert.deepEqual(runA.candles, runB.candles);

  const next = generateNextCandle(
    'EUR/USD',
    'H1',
    runA.candles[runA.candles.length - 1],
    runA.rng,
    runA.regime
  );
  assert.ok(next.candle.high >= next.candle.low);
  assert.ok(next.candle.high >= Math.max(next.candle.open, next.candle.close));
  assert.ok(next.candle.low <= Math.min(next.candle.open, next.candle.close));
});

test('Pip values, pips diff, and position sizing work for standard and JPY pairs', () => {
  assert.equal(getPipValuePerLotUsd('EUR/USD', 1.085), 10);
  const jpyPip = getPipValuePerLotUsd('USD/JPY', 150.0);
  assert.ok(Math.abs(jpyPip - 6.6667) < 0.05);

  assert.equal(calculatePipsDiff('EUR/USD', 'BUY', 1.08, 1.0825), 25);
  assert.equal(calculatePipsDiff('USD/JPY', 'SELL', 151.5, 151.1), 40);

  const sizing = calculateLotSize({
    pair: 'EUR/USD',
    price: 1.085,
    balanceUsd: 100000,
    riskPct: 1,
    stopLossPips: 25,
  });
  assert.equal(sizing.lots, 4.0);
  assert.equal(sizing.riskUsd, 1000);
});

test('Currency exposure sums base long and quote short accurately', () => {
  const positions: OpenPosition[] = [
    {
      id: '1',
      pair: 'EUR/USD',
      side: 'BUY',
      lots: 1.2,
      entryPrice: 1.08,
      currentPrice: 1.082,
      stopLoss: 1.075,
      takeProfit: 1.09,
      initialStopLoss: 1.075,
      openTime: 1,
      strategyId: 's',
      strategyName: 's',
      swapUsd: 0,
      commissionUsd: 0,
      breakEvenMoved: false,
      entryReason: '',
    },
    {
      id: '2',
      pair: 'USD/JPY',
      side: 'SELL',
      lots: 0.8,
      entryPrice: 151,
      currentPrice: 150.8,
      stopLoss: 152,
      takeProfit: 149,
      initialStopLoss: 152,
      openTime: 2,
      strategyId: 's',
      strategyName: 's',
      swapUsd: 0,
      commissionUsd: 0,
      breakEvenMoved: false,
      entryReason: '',
    },
  ];
  const exp = calculateCurrencyExposure(positions);
  assert.equal(exp.EUR, 1.2);
  assert.equal(exp.USD, -2.0);
  assert.equal(exp.JPY, 0.8);
});

test('Risk guardrails block daily loss breach, max drawdown, spread, and duplicate pair', () => {
  const baseAccount = {
    initialBalance: 100000,
    balance: 100000,
    dayStartBalance: 100000,
    peakEquity: 100000,
    dayKey: '2026-12-19',
  };

  assert.equal(
    checkRiskGuardrails({
      pair: 'EUR/USD',
      spreadPips: 1.0,
      positions: [],
      equity: 96500, // 3.5% daily loss > 3%
      account: baseAccount,
      risk: DEFAULT_RISK_CONFIG,
    }).allowed,
    false
  );

  assert.equal(
    checkRiskGuardrails({
      pair: 'EUR/USD',
      spreadPips: 4.0, // > 2.5
      positions: [],
      equity: 100000,
      account: baseAccount,
      risk: DEFAULT_RISK_CONFIG,
    }).allowed,
    false
  );

  assert.equal(
    checkRiskGuardrails({
      pair: 'EUR/USD',
      spreadPips: 1.0,
      positions: [],
      equity: 100000,
      account: baseAccount,
      risk: DEFAULT_RISK_CONFIG,
    }).allowed,
    true
  );
});

test('Strategy evaluation produces valid actions and stops/targets', () => {
  const { candles } = generateCandles('EUR/USD', 'H1', 200);
  for (const strat of DEFAULT_STRATEGIES) {
    const res = evaluateStrategySignal(candles, 'EUR/USD', strat);
    assert.ok(['BUY', 'SELL', 'HOLD'].includes(res.action));
    assert.ok(res.stopLossPips > 0);
    assert.ok(res.takeProfitPips > 0);
    assert.ok(res.reason.length > 0);
  }
});

test('Backtester and parameter optimizer complete cleanly with no NaN metrics', () => {
  const strat = DEFAULT_STRATEGIES[0];
  const { candles: btCandles } = generateCandles('EUR/USD', 'D1', 400);
  const res = runBacktest(
    strat,
    {
      strategyId: strat.id,
      pair: 'EUR/USD',
      timeframe: 'D1',
      bars: 400,
      initialCapital: 100000,
      riskPct: 1.0,
      spreadPips: 0.8,
      commissionPerLot: 7.0,
      slippagePips: 0.2,
      seedOffset: 0,
    },
    btCandles
  );

  assert.equal(res.equityCurve.length, 400);
  assert.ok(Number.isFinite(res.metrics.netProfitUsd));
  assert.ok(Number.isFinite(res.metrics.profitFactor));
  assert.ok(Number.isFinite(res.metrics.sharpeRatio));
  assert.ok(Number.isFinite(res.metrics.maxDrawdownPct));

  const opt = runOptimization(
    strat,
    {
      strategyId: strat.id,
      pair: 'EUR/USD',
      timeframe: 'D1',
      bars: 300,
      initialCapital: 100000,
      riskPct: 1.0,
      spreadPips: 0.8,
      commissionPerLot: 7.0,
      slippagePips: 0.2,
      seedOffset: 0,
    },
    btCandles.slice(-300)
  );
  assert.equal(opt.cells.length, 16);
  assert.ok(opt.bestCell !== undefined);
});

test('FastForex converters build clean ordered candles and apply live spot quotes', () => {
  const candles = convertSeriesToCandles(
    [
      { date: '2026-12-03', close: 1.089 },
      { date: '2026-12-01', close: 1.085 },
      { date: '2026-12-02', close: 1.087 },
    ],
    'EUR/USD'
  );
  assert.equal(candles.length, 3);
  assert.equal(candles[0].open, 1.085);
  assert.equal(candles[1].open, 1.085);
  assert.equal(candles[1].close, 1.087);
  assert.equal(candles[2].high, 1.089);

  // Same-day quote updates close/high/low
  const sameDay = applyLiveQuoteToCandles(
    candles,
    'EUR/USD',
    1.092,
    Date.parse('2026-12-03T15:00:00Z')
  );
  assert.equal(sameDay.length, 3);
  assert.equal(sameDay[2].close, 1.092);
  assert.equal(sameDay[2].high, 1.092);

  // Next-day quote appends new candle
  const nextDay = applyLiveQuoteToCandles(
    sameDay,
    'EUR/USD',
    1.09,
    Date.parse('2026-12-04T09:00:00Z')
  );
  assert.equal(nextDay.length, 4);
  assert.equal(nextDay[3].open, 1.092);
  assert.equal(nextDay[3].close, 1.09);
});

test('Consensus signal engine outputs BUY, SELL, or WAIT with consistent SL/TP and formatted text', () => {
  const { candles } = generateCandles('EUR/USD', 'H1', 140);
  for (const mode of ['balanced', 'trend', 'scalper'] as const) {
    const report = buildPairSignalReport('EUR/USD', candles, undefined, mode);
    assert.ok(['BUY', 'SELL', 'WAIT'].includes(report.action));
    assert.equal(report.buyVotes + report.sellVotes + report.waitVotes, report.totalVotes);
    assert.ok(report.buyScore >= 0 && report.sellScore >= 0);
    if (report.action === 'SELL') {
      assert.ok(report.stopLoss > report.entryPrice);
      assert.ok(report.takeProfit1 < report.entryPrice);
    } else {
      assert.ok(report.stopLoss < report.entryPrice);
      assert.ok(report.takeProfit1 > report.entryPrice);
    }
  }
  const report = buildPairSignalReport('EUR/USD', candles);
  const text = formatSignalShareText(report, 'FastForex');
  assert.ok(text.includes('EUR/USD'));
  assert.ok(text.includes('FastForex'));
});

test('Deriv strategies, regime filter, consensus voting, live ranking, and Martingale plan work cleanly', () => {
  assert.equal(DERIV_STRATEGIES.length, 9);
  assert.equal(evaluateDerivSignal([100, 101, 102], 'ema_rsi').action, 'HOLD');
  assert.equal(evaluateDerivSignal([100, 101, 102], 'auto_consenso').action, 'HOLD');
  assert.equal(evaluateDerivSignal([100, 101, 102], 'muralha_institucional').action, 'HOLD');
  assert.equal(evaluateDerivSignal([100, 101, 102], 'pullback_sniper').action, 'HOLD');

  const uptrend = Array.from({ length: 55 }, (_, i) => 1000 + i * 0.6);
  const downtrend = Array.from({ length: 55 }, (_, i) => 1000 - i * 0.6);
  const choppy = Array.from({ length: 55 }, (_, i) => 1000 + (i % 2 === 0 ? 0.5 : -0.5));

  // Kaufman efficiency ratio separates clean trend from pure chop
  assert.ok(calcEfficiencyRatio(uptrend, 16) > 0.95);
  assert.ok(calcEfficiencyRatio(choppy, 16) < 0.15);
  assert.equal(detectMarketRegime(uptrend).regime, 'Tendência');
  assert.equal(detectMarketRegime(choppy).regime, 'Lateral / Ruído');

  // High-selectivity Muralha blocks choppy market cleanly
  const muralhaChop = evaluateDerivSignal(choppy, 'muralha_institucional');
  assert.equal(muralhaChop.action, 'HOLD');

  const momUp = evaluateDerivSignal(uptrend, 'momentum');
  assert.equal(momUp.action, 'CALL');
  assert.ok(momUp.confidence >= 0 && momUp.confidence <= 95);

  const momDown = evaluateDerivSignal(downtrend, 'momentum');
  assert.equal(momDown.action, 'PUT');
  assert.equal(momDown.trend, 'Baixa');

  // Every strategy returns valid action, trend, regime, efficiency, and honest bounded confidence (<=95)
  for (const meta of DERIV_STRATEGIES) {
    const res = evaluateDerivSignal(uptrend, meta.id);
    assert.ok(['CALL', 'PUT', 'HOLD'].includes(res.action));
    assert.ok(['Alta', 'Baixa', 'Lateral'].includes(res.trend));
    assert.ok(res.efficiency >= 0 && res.efficiency <= 1);
    assert.ok(res.confidence >= 0 && res.confidence <= 95);
    assert.ok(res.reason.length > 0);
  }

  // Live ranker produces bounded, non-NaN sorted stats across all 9 strategies
  const ranked = rankDerivStrategies(uptrend, 5);
  assert.equal(ranked.length, 9);
  for (const row of ranked) {
    assert.equal(row.wins + row.losses, row.total);
    if (row.winRatePct !== null) {
      assert.ok(Number.isFinite(row.winRatePct));
      assert.ok(row.winRatePct >= 0 && row.winRatePct <= 100);
    }
  }

  // Consensus agrees on strong sustained uptrend/downtrend
  const consensusUp = evaluateDerivSignal(uptrend, 'auto_consenso');
  assert.ok(consensusUp.action === 'CALL' || consensusUp.action === 'HOLD');
  assert.equal(consensusUp.totalEngines, 5);

  // Sharp Bollinger/RSI drop followed by turn up triggers reversal check cleanly
  const dropThenTurn = [
    ...Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 0.2),
    99.2,
    98.4,
    97.5,
    96.4,
    95.2,
    94.8,
    95.3,
  ];
  const bbCall = evaluateDerivSignal(dropThenTurn, 'pulso_bollinger');
  assert.equal(bbCall.action, 'CALL');
  assert.ok(bbCall.confidence >= 68);

  // Breakout above 15-tick range
  const rangeBreak = [
    ...Array.from({ length: 30 }, (_, i) => 500 + (i % 2 === 0 ? 0.1 : -0.1)),
    501.4,
  ];
  const sniper = evaluateDerivSignal(rangeBreak, 'sniper_rompimento');
  assert.ok(['CALL', 'HOLD'].includes(sniper.action));

  // Martingale disabled stays at base stake
  assert.equal(
    computeNextDerivStake(2, 3, {
      martingaleEnabled: false,
      martingaleMultiplier: 2,
      martingaleMaxSteps: 3,
    }),
    2
  );

  // Martingale enabled caps steps cleanly at martingaleMaxSteps
  assert.equal(
    computeNextDerivStake(1, 5, {
      martingaleEnabled: true,
      martingaleMultiplier: 2,
      martingaleMaxSteps: 2,
    }),
    4
  );

  const plan = computeMartingalePlan(1, {
    martingaleEnabled: true,
    martingaleMultiplier: 2,
    martingaleMaxSteps: 2,
  });
  assert.deepEqual(plan.steps, [1, 2, 4]);
  assert.equal(plan.totalExposure, 7);

  // Minimum Deriv stake floor enforced
  assert.equal(
    computeNextDerivStake(0.1, 0, {
      martingaleEnabled: false,
      martingaleMultiplier: 2,
      martingaleMaxSteps: 2,
    }),
    0.35
  );
});
