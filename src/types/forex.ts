export type PairSymbol = string;

export type Timeframe = 'M5' | 'M15' | 'H1' | 'H4' | 'D1';

export type CurrencyCode = string;

export type TradingSession = 'Sydney' | 'Tóquio' | 'Londres' | 'Nova York';

export type StrategyArchetype =
  | 'ema_adx'
  | 'bollinger_rsi'
  | 'session_breakout'
  | 'triple_confluence';

export type OrderSide = 'BUY' | 'SELL';

export type SignalAction = 'BUY' | 'SELL' | 'HOLD';

export type NavView =
  | 'signals'
  | 'deriv'
  | 'ai'
  | 'dashboard'
  | 'customize'
  | 'strategies'
  | 'backtest'
  | 'risk'
  | 'history'
  | 'admin';

export type SignalMode = 'balanced' | 'trend' | 'scalper';

export type IndicatorKey =
  | 'emaCross'
  | 'emaMacro'
  | 'rsi'
  | 'macd'
  | 'bollinger'
  | 'momentum';

export interface IndicatorConfig {
  emaFast: number;
  emaSlow: number;
  emaMacro: number;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  bbPeriod: number;
  bbStdDev: number;
}

export interface UserPreferencesDoc {
  pairs: string[];
  enabledIndicators: IndicatorKey[];
  signalMode: SignalMode;
  indicatorConfig: IndicatorConfig;
}

export type SubscriptionStatus = 'trial' | 'active' | 'expired';

export type SubscriptionPlan =
  | 'trial_40m'
  | 'weekly'
  | 'monthly_1200_mzn'
  | 'custom_minutes';

export interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  trialStartedAtMs: number;
  trialEndsAtMs: number;
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlan: SubscriptionPlan;
}

export interface AdminUserRow extends UserProfileDoc {
  updatedAtMs: number;
}

export interface AdminPaymentRow {
  id: string;
  ownerId: string;
  reference: string;
  phone: string;
  amountMzn: number;
  status: 'pending' | 'completed' | 'failed';
  providerId: string;
  createdAtMs: number;
}

export interface LiveFeedState {
  source: 'fastforex' | 'unconfigured' | 'error' | 'loading';
  configured: boolean;
  updatedAt: number | null;
  message?: string;
}

export interface PairSpec {
  symbol: PairSymbol;
  base: CurrencyCode;
  quote: CurrencyCode;
  label: string;
  decimals: number;
  pipSize: number;
  baseSpreadPips: number;
  seedPrice: number;
  baseVolatility: number; // per H1 bar std dev as ratio
  contractSize: number; // 100_000 units per standard lot
  swapLongPips: number;
  swapShortPips: number;
}

export interface Candle {
  time: number; // epoch ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  spreadPips: number;
}

export interface BollingerPoint {
  upper: number | null;
  middle: number | null;
  lower: number | null;
}

export interface MACDResult {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
}

export interface StrategyParams {
  emaFast: number;
  emaSlow: number;
  emaFilter: number;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  bbPeriod: number;
  bbStdDev: number;
  atrPeriod: number;
  atrStopMult: number;
  atrTakeMult: number;
  adxPeriod: number;
  adxMin: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  breakoutLookback: number;
  useTrendFilter: boolean;
  maxSpreadPips: number;
  sessions: TradingSession[];
}

export interface StrategyConfig {
  id: string;
  name: string;
  archetype: StrategyArchetype;
  description: string;
  enabled: boolean;
  timeframe: Timeframe;
  pairs: PairSymbol[];
  riskMultiplier: number; // 0.5 - 2.0 applied to global risk %
  params: StrategyParams;
  createdAt: number;
  updatedAt: number;
}

export interface SignalEvaluation {
  action: SignalAction;
  confidence: number; // 0 to 100 (indicator confluence ratio)
  reason: string;
  stopLossPips: number;
  takeProfitPips: number;
  indicators: {
    price: number;
    emaFast: number | null;
    emaSlow: number | null;
    emaFilter: number | null;
    rsi: number | null;
    atr: number | null;
    adx: number | null;
    bbUpper: number | null;
    bbLower: number | null;
    macdHist: number | null;
  };
}

export interface OpenPosition {
  id: string;
  pair: PairSymbol;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  takeProfit: number;
  initialStopLoss: number;
  openTime: number;
  strategyId: string;
  strategyName: string;
  swapUsd: number;
  commissionUsd: number;
  breakEvenMoved: boolean;
  entryReason: string;
}

export interface ClosedTrade {
  id: string;
  pair: PairSymbol;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  openTime: number;
  closeTime: number;
  strategyId: string;
  strategyName: string;
  pips: number;
  grossPnlUsd: number;
  commissionUsd: number;
  swapUsd: number;
  netPnlUsd: number;
  rMultiple: number;
  exitReason: 'Take Profit' | 'Stop Loss' | 'Trailing Stop' | 'Break-Even' | 'Manual' | 'Sinal Oposto' | 'Fim do Backtest' | 'Trava de Risco';
  entryReason: string;
}

export interface RiskConfig {
  riskPerTradePct: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxPositionsPerCurrency: number;
  maxSpreadPips: number;
  leverage: number;
  commissionPerLotUsd: number;
  slippagePips: number;
  autoBreakEvenEnabled: boolean;
  autoBreakEvenR: number;
  trailingStopEnabled: boolean;
  trailingStopAtrMult: number;
  closeOnOppositeSignal: boolean;
}

export interface BotEventLog {
  id: string;
  time: number;
  level: 'info' | 'trade' | 'warning' | 'risk';
  pair?: PairSymbol;
  strategyName?: string;
  message: string;
}

export interface AccountState {
  initialBalance: number;
  balance: number;
  dayStartBalance: number;
  peakEquity: number;
  dayKey: string;
}

export interface BacktestConfig {
  strategyId: string;
  pair: PairSymbol;
  timeframe: Timeframe;
  bars: number;
  initialCapital: number;
  riskPct: number;
  spreadPips: number;
  commissionPerLot: number;
  slippagePips: number;
  seedOffset: number;
}

export interface EquityPoint {
  time: number;
  equity: number;
  balance: number;
  benchmark: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netProfitUsd: number;
  netProfitPct: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  profitFactor: number;
  expectancyUsd: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRR: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgDurationBars: number;
  totalCommissionUsd: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  strategyName: string;
  metrics: BacktestMetrics;
  equityCurve: EquityPoint[];
  trades: ClosedTrade[];
  candles: Candle[];
}

export interface OptimizationCell {
  fastParam: number;
  slowParam: number;
  netProfitPct: number;
  profitFactor: number;
  winRatePct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  trades: number;
}

export interface OptimizationResult {
  fastLabel: string;
  slowLabel: string;
  fastKey: keyof StrategyParams;
  slowKey: keyof StrategyParams;
  fastValues: number[];
  slowValues: number[];
  cells: OptimizationCell[];
  bestCell: OptimizationCell;
}

export interface ChartMarker {
  time: number;
  price: number;
  side: OrderSide;
  kind: 'entry' | 'exit';
  label: string;
}
