import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  DEFAULT_RISK_CONFIG,
  DEFAULT_USER_PREFERENCES,
  getPairSpec,
  INITIAL_BALANCE,
  STRATEGY_ARCHETYPE_LABELS,
} from './engine/constants';
import {
  applyLiveQuoteToCandles,
  convertSeriesToCandles,
  FastForexPoint,
} from './engine/fastforex';
import { roundPrice } from './engine/marketSim';
import {
  calculateLotSize,
  calculatePipsDiff,
  calculateUnrealizedPnL,
  checkRiskGuardrails,
  getPipValuePerLotUsd,
} from './engine/risk';
import { buildPairSignalReport, SignalUserConfig } from './engine/signals';
import { evaluateStrategySignal } from './engine/strategies';
import {
  createEmptyAccountState,
  loadWorkspace,
  saveWorkspace,
} from './engine/storage';
import { auth, testFirestoreConnection } from './firebase';
import {
  ensureUserProfile,
  loadUserPreferences,
  markTrialExpired,
  saveUserPreferences,
} from './services/userService';
import { isAdminEmail } from './services/adminService';
import {
  AccountState,
  BotEventLog,
  Candle,
  ClosedTrade,
  LiveFeedState,
  NavView,
  OpenPosition,
  OrderSide,
  PairSymbol,
  RiskConfig,
  SignalMode,
  StrategyConfig,
  UserPreferencesDoc,
  UserProfileDoc,
} from './types/forex';
import { AuthView } from './components/AuthView';
import { PaywallView } from './components/PaywallView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { SignalsView } from './components/SignalsView';
import { ChartAnalyzerView } from './components/ChartAnalyzerView';
import { DashboardView } from './components/DashboardView';
import { CustomizeView } from './components/CustomizeView';
import { StrategiesView } from './components/StrategiesView';
import { BacktestView } from './components/BacktestView';
import { RiskView } from './components/RiskView';
import { HistoryView } from './components/HistoryView';
import { AdminView } from './components/AdminView';
import { DerivBotView } from './components/DerivBotView';

function playSignalTone(side: 'BUY' | 'SELL') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = side === 'BUY' ? 660 : 440;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
  } catch {
    // Ignore audio context blocks
  }
}

export default function App() {
  const initialWorkspace = useMemo(() => loadWorkspace(), []);

  // Auth & 40-minute trial state
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [paywallOpen, setPaywallOpen] = useState(false);

  // User customizable currencies & indicators (synced to Firestore)
  const [userPrefs, setUserPrefs] = useState<UserPreferencesDoc>(
    () => structuredClone(DEFAULT_USER_PREFERENCES)
  );
  const activePairs = userPrefs.pairs;
  const signalMode = userPrefs.signalMode;
  const signalUserConfig = useMemo<SignalUserConfig>(
    () => ({
      enabledIndicators: userPrefs.enabledIndicators,
      indicatorConfig: userPrefs.indicatorConfig,
    }),
    [userPrefs.enabledIndicators, userPrefs.indicatorConfig]
  );

  // Navigation & desk state
  const [activeView, setActiveView] = useState<NavView>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'deriv') return 'deriv';
    } catch {
      // Ignore invalid URL context
    }
    return 'signals';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedPair, setSelectedPair] = useState<PairSymbol>(
    DEFAULT_USER_PREFERENCES.pairs[0] ?? 'EUR/USD'
  );
  const [botRunning, setBotRunning] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);

  const [strategies, setStrategies] = useState<StrategyConfig[]>(
    initialWorkspace.strategies
  );
  const [risk, setRisk] = useState<RiskConfig>(initialWorkspace.risk);
  const [account, setAccount] = useState<AccountState>(initialWorkspace.account);
  const [openPositions, setOpenPositions] = useState<OpenPosition[]>(
    initialWorkspace.openPositions
  );
  const [closedTrades, setClosedTrades] = useState<ClosedTrade[]>(
    initialWorkspace.closedTrades
  );
  const [eventLogs, setEventLogs] = useState<BotEventLog[]>(
    initialWorkspace.eventLogs
  );
  const [backtestTargetId, setBacktestTargetId] = useState<string | null>(null);

  const [candlesByPair, setCandlesByPair] = useState<Record<PairSymbol, Candle[]>>({});
  const [liveQuotes, setLiveQuotes] = useState<Partial<Record<PairSymbol, number>>>({});
  const [liveFeed, setLiveFeed] = useState<LiveFeedState>({
    source: 'loading',
    configured: false,
    updatedAt: null,
  });

  const lastStrongSignalsRef = useRef<Partial<Record<PairSymbol, string>>>({});
  const lastEvaluatedQuoteRef = useRef<string>('');
  const historyLoadedKeyRef = useRef<string>('');
  const expiredMarkedRef = useRef(false);

  // Test Firestore connection on boot
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  const loadAccountData = useCallback((user: User) => {
    setAuthReady(false);
    setProfileError(null);
    Promise.all([ensureUserProfile(user), loadUserPreferences(user.uid)])
      .then(([prof, prefs]) => {
        setProfile(prof);
        setUserPrefs(prefs);
        if (prefs.pairs.length > 0) {
          setSelectedPair((cur) => (prefs.pairs.includes(cur) ? cur : prefs.pairs[0]));
        }
        setAuthReady(true);
      })
      .catch((err: unknown) => {
        const raw = err instanceof Error ? err.message : '';
        if (raw.toLowerCase().includes('permission')) {
          setProfileError(
            'Acesso negado ao criar o perfil no Firestore. Verifique se a data e hora do seu dispositivo estão em modo automático e tente novamente.'
          );
        } else if (raw.toLowerCase().includes('offline')) {
          setProfileError('Sem ligação à base de dados. Verifique a internet e tente novamente.');
        } else {
          setProfileError('Não foi possível carregar o seu perfil. Tente novamente.');
        }
        setAuthReady(true);
      });
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (!user) {
        setProfile(null);
        setProfileError(null);
        setPaywallOpen(false);
        setBotRunning(false);
        expiredMarkedRef.current = false;
        setAuthReady(true);
        return;
      }
      loadAccountData(user);
    });
    return () => unsub();
  }, [loadAccountData]);

  // Live 1-second timer for trial and time-limited paid plans
  useEffect(() => {
    if (!profile) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [profile]);

  const isAdminUser = isAdminEmail(authUser?.email);

  const hasPaidExpiry = Boolean(
    profile &&
      profile.subscriptionStatus === 'active' &&
      profile.trialEndsAtMs > profile.trialStartedAtMs + 60 * 60 * 1000
  );
  const remainingMs = profile
    ? Math.max(0, profile.trialEndsAtMs - nowMs)
    : 0;
  const trialExpired = Boolean(
    !isAdminUser &&
      profile &&
      (profile.subscriptionStatus === 'expired' ||
        (profile.subscriptionStatus === 'trial' && remainingMs <= 0) ||
        (hasPaidExpiry && remainingMs <= 0))
  );

  // Persist expired status cleanly once timer hits 0 (never for admin)
  useEffect(() => {
    if (
      !isAdminUser &&
      profile &&
      trialExpired &&
      (profile.subscriptionStatus === 'trial' || hasPaidExpiry) &&
      !expiredMarkedRef.current
    ) {
      expiredMarkedRef.current = true;
      setBotRunning(false);
      setProfile((prev) => (prev ? { ...prev, subscriptionStatus: 'expired' } : prev));
      void markTrialExpired(profile.uid);
    }
  }, [isAdminUser, profile, trialExpired, hasPaidExpiry]);

  // Refs for latest state inside polling callbacks
  const stateRef = useRef({
    candlesByPair,
    openPositions,
    account,
    risk,
    strategies,
    botRunning,
    soundEnabled,
    activePairs,
    signalMode,
    signalUserConfig,
  });
  stateRef.current = {
    candlesByPair,
    openPositions,
    account,
    risk,
    strategies,
    botRunning,
    soundEnabled,
    activePairs,
    signalMode,
    signalUserConfig,
  };

  useEffect(() => {
    saveWorkspace({
      strategies,
      risk,
      account,
      openPositions,
      closedTrades,
      eventLogs: eventLogs.slice(0, 120),
    });
  }, [strategies, risk, account, openPositions, closedTrades, eventLogs]);

  const appendLog = useCallback(
    (entry: Omit<BotEventLog, 'id' | 'time'>, customTime?: number) => {
      setEventLogs((prev) => [
        {
          ...entry,
          id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time: customTime ?? Date.now(),
        },
        ...prev.slice(0, 119),
      ]);
    },
    []
  );

  const closePositionInternal = useCallback(
    (
      pos: OpenPosition,
      exitPrice: number,
      reason: ClosedTrade['exitReason'],
      closeTime: number
    ): ClosedTrade => {
      const spec = getPairSpec(pos.pair);
      const roundedExit = roundPrice(exitPrice, spec.decimals);
      const pips = calculatePipsDiff(pos.pair, pos.side, pos.entryPrice, roundedExit);
      const pipVal = getPipValuePerLotUsd(pos.pair, roundedExit);
      const grossPnlUsd = Number((pips * pipVal * pos.lots).toFixed(2));
      const netPnlUsd = Number((grossPnlUsd - pos.commissionUsd + pos.swapUsd).toFixed(2));
      const initRiskPips = Math.max(
        1,
        Math.abs(pos.entryPrice - pos.initialStopLoss) / spec.pipSize
      );
      const rMultiple = Number((pips / initRiskPips).toFixed(2));

      return {
        id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pair: pos.pair,
        side: pos.side,
        lots: pos.lots,
        entryPrice: pos.entryPrice,
        exitPrice: roundedExit,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        openTime: pos.openTime,
        closeTime,
        strategyId: pos.strategyId,
        strategyName: pos.strategyName,
        pips,
        grossPnlUsd,
        commissionUsd: pos.commissionUsd,
        swapUsd: pos.swapUsd,
        netPnlUsd,
        rMultiple,
        exitReason: reason,
        entryReason: pos.entryReason,
      };
    },
    []
  );

  const processMarketTick = useCallback(
    (
      quotes: Partial<Record<PairSymbol, number>>,
      nextCandlesMap: Record<PairSymbol, Candle[]>,
      timestampMs: number
    ) => {
      const {
        openPositions: curPositions,
        account: curAccount,
        risk: curRisk,
        strategies: curStrategies,
        botRunning: isRunning,
        soundEnabled: isSoundOn,
        activePairs: pairs,
        signalMode: curMode,
        signalUserConfig: curUserCfg,
      } = stateRef.current;

      // Audio alerts for new strong consensus signals
      if (isSoundOn) {
        for (const pair of pairs) {
          const candles = nextCandlesMap[pair];
          if (!candles?.length) continue;
          const rep = buildPairSignalReport(
            pair,
            candles,
            quotes[pair],
            curMode,
            curUserCfg
          );
          const prevKey = lastStrongSignalsRef.current[pair];
          const sigKey = `${rep.action}-${rep.strength}`;
          if (rep.action !== 'WAIT' && rep.strength === 'Forte' && prevKey !== sigKey) {
            playSignalTone(rep.action);
            lastStrongSignalsRef.current[pair] = sigKey;
          } else if (rep.action === 'WAIT') {
            lastStrongSignalsRef.current[pair] = undefined;
          }
        }
      }

      // 1. Mark-to-market open positions + SL/TP/Break-Even/Trailing Stop on real live quote
      const newlyClosed: ClosedTrade[] = [];
      let surviving: OpenPosition[] = [];

      for (const pos of curPositions) {
        const live = quotes[pos.pair];
        const candles = nextCandlesMap[pos.pair];
        const spec = getPairSpec(pos.pair);
        const refPrice = live ?? candles?.[candles.length - 1]?.close ?? pos.currentPrice;
        const spreadPrice = spec.baseSpreadPips * spec.pipSize;
        const mark = pos.side === 'BUY' ? refPrice : refPrice + spreadPrice;

        let hitExit: { price: number; reason: ClosedTrade['exitReason'] } | null = null;
        if (pos.side === 'BUY') {
          if (mark <= pos.stopLoss) {
            hitExit = {
              price: pos.stopLoss,
              reason: pos.breakEvenMoved ? 'Break-Even' : 'Stop Loss',
            };
          } else if (mark >= pos.takeProfit) {
            hitExit = { price: pos.takeProfit, reason: 'Take Profit' };
          }
        } else {
          if (mark >= pos.stopLoss) {
            hitExit = {
              price: pos.stopLoss,
              reason: pos.breakEvenMoved ? 'Break-Even' : 'Stop Loss',
            };
          } else if (mark <= pos.takeProfit) {
            hitExit = { price: pos.takeProfit, reason: 'Take Profit' };
          }
        }

        if (hitExit) {
          const closed = closePositionInternal(pos, hitExit.price, hitExit.reason, timestampMs);
          newlyClosed.push(closed);
          appendLog(
            {
              level: 'trade',
              pair: pos.pair,
              strategyName: pos.strategyName,
              message: `${hitExit.reason} em ${closed.exitPrice.toFixed(spec.decimals)} (${closed.pips >= 0 ? '+' : ''}${closed.pips.toFixed(1)}p).`,
            },
            timestampMs
          );
          continue;
        }

        let nextSL = pos.stopLoss;
        let beMoved = pos.breakEvenMoved;
        const initDist = Math.abs(pos.entryPrice - pos.initialStopLoss);

        if (curRisk.autoBreakEvenEnabled && !beMoved && initDist > 0) {
          const trigger = initDist * curRisk.autoBreakEvenR;
          if (pos.side === 'BUY' && mark >= pos.entryPrice + trigger) {
            nextSL = roundPrice(pos.entryPrice + spec.pipSize * 0.5, spec.decimals);
            beMoved = true;
            appendLog(
              {
                level: 'info',
                pair: pos.pair,
                strategyName: pos.strategyName,
                message: `Break-Even: SL em ${nextSL.toFixed(spec.decimals)}.`,
              },
              timestampMs
            );
          } else if (pos.side === 'SELL' && mark <= pos.entryPrice - trigger) {
            nextSL = roundPrice(pos.entryPrice - spec.pipSize * 0.5, spec.decimals);
            beMoved = true;
            appendLog(
              {
                level: 'info',
                pair: pos.pair,
                strategyName: pos.strategyName,
                message: `Break-Even: SL em ${nextSL.toFixed(spec.decimals)}.`,
              },
              timestampMs
            );
          }
        }

        if (curRisk.trailingStopEnabled && beMoved && initDist > 0) {
          const trailDist = initDist * (curRisk.trailingStopAtrMult / 1.6);
          if (pos.side === 'BUY') {
            const candidate = roundPrice(mark - trailDist, spec.decimals);
            if (candidate > nextSL) nextSL = candidate;
          } else {
            const candidate = roundPrice(mark + trailDist, spec.decimals);
            if (candidate < nextSL) nextSL = candidate;
          }
        }

        surviving.push({
          ...pos,
          currentPrice: mark,
          stopLoss: nextSL,
          breakEvenMoved: beMoved,
        });
      }

      const realizedDelta = newlyClosed.reduce((s, t) => s + t.netPnlUsd, 0);
      const updatedBalance = Number((curAccount.balance + realizedDelta).toFixed(2));
      const curUnrealized = surviving.reduce(
        (s, p) =>
          s +
          calculateUnrealizedPnL(p.pair, p.side, p.lots, p.entryPrice, p.currentPrice)
            .pnlUsd,
        0
      );
      const updatedEquity = Number((updatedBalance + curUnrealized).toFixed(2));
      const updatedAccount: AccountState = {
        ...curAccount,
        balance: updatedBalance,
        peakEquity: Math.max(curAccount.peakEquity, updatedEquity),
      };

      // 2. Evaluate enabled bot strategies when botRunning is active & quote snapshot changed
      const quoteSig = pairs.map((p) => `${p}:${quotes[p] ?? ''}`).join('|');
      if (isRunning && quoteSig !== lastEvaluatedQuoteRef.current) {
        lastEvaluatedQuoteRef.current = quoteSig;
        const activeStrategies = curStrategies.filter((s) => s.enabled);

        for (const strat of activeStrategies) {
          for (const pair of strat.pairs) {
            const candles = nextCandlesMap[pair];
            if (!candles || candles.length < 30) continue;
            const livePrice = quotes[pair] ?? candles[candles.length - 1].close;
            const sig = evaluateStrategySignal(candles, pair, strat);
            if (sig.action === 'HOLD') continue;

            const existingSamePair = surviving.find((p) => p.pair === pair);
            if (
              existingSamePair &&
              curRisk.closeOnOppositeSignal &&
              existingSamePair.side !== sig.action
            ) {
              const closed = closePositionInternal(
                existingSamePair,
                livePrice,
                'Sinal Oposto',
                timestampMs
              );
              newlyClosed.push(closed);
              surviving = surviving.filter((p) => p.id !== existingSamePair.id);
            }

            const spec = getPairSpec(pair);
            const guard = checkRiskGuardrails({
              pair,
              spreadPips: spec.baseSpreadPips,
              positions: surviving,
              equity: updatedEquity,
              account: updatedAccount,
              risk: curRisk,
            });

            if (!guard.allowed) {
              if (guard.reason?.includes('diária') || guard.reason?.includes('Drawdown')) {
                setBotRunning(false);
                appendLog(
                  {
                    level: 'risk',
                    pair,
                    strategyName: strat.name,
                    message: `Bot pausado: ${guard.reason}`,
                  },
                  timestampMs
                );
              }
              continue;
            }

            const spreadPrice = spec.baseSpreadPips * spec.pipSize;
            const entry =
              sig.action === 'BUY'
                ? roundPrice(livePrice + spreadPrice / 2, spec.decimals)
                : roundPrice(livePrice - spreadPrice / 2, spec.decimals);

            const sizing = calculateLotSize({
              pair,
              price: entry,
              balanceUsd: updatedBalance,
              riskPct: curRisk.riskPerTradePct * strat.riskMultiplier,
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

            const newPos: OpenPosition = {
              id: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              pair,
              side: sig.action,
              lots: sizing.lots,
              entryPrice: entry,
              currentPrice: entry,
              stopLoss,
              takeProfit,
              initialStopLoss: stopLoss,
              openTime: timestampMs,
              strategyId: strat.id,
              strategyName: strat.name,
              swapUsd: 0,
              commissionUsd: Number((sizing.lots * curRisk.commissionPerLotUsd).toFixed(2)),
              breakEvenMoved: false,
              entryReason: sig.reason,
            };

            surviving.push(newPos);
            appendLog(
              {
                level: 'trade',
                pair,
                strategyName: strat.name,
                message: `${sig.action === 'BUY' ? 'COMPRA' : 'VENDA'} ${sizing.lots.toFixed(2)} em ${entry.toFixed(spec.decimals)} — ${sig.reason}`,
              },
              timestampMs
            );
          }
        }
      }

      if (newlyClosed.length > 0) {
        setClosedTrades((prev) => [...newlyClosed, ...prev]);
      }
      if (curPositions.length > 0 || newlyClosed.length > 0 || surviving.length > 0) {
        setOpenPositions(surviving);
        setAccount(updatedAccount);
      }
    },
    [appendLog, closePositionInternal]
  );

  const pairsQueryKey = activePairs.slice().sort().join(',');

  const loadHistory = useCallback(
    async (pairsToLoad: string[]): Promise<Record<PairSymbol, Candle[]> | null> => {
      const qs = encodeURIComponent(pairsToLoad.join(','));
      const key = pairsToLoad.slice().sort().join(',');
      try {
        const resp = await fetch(`/api/forex/all-history?days=180&pairs=${qs}`);
        const data = (await resp.json()) as {
          source: 'fastforex' | 'unconfigured' | 'error';
          configured: boolean;
          series?: Partial<Record<PairSymbol, FastForexPoint[]>>;
        };

        if (data.source === 'fastforex' && data.series) {
          const next: Record<PairSymbol, Candle[]> = {};
          for (const pair of pairsToLoad) {
            const pts = data.series[pair];
            if (Array.isArray(pts) && pts.length > 0) {
              next[pair] = convertSeriesToCandles(pts, pair);
            }
          }
          historyLoadedKeyRef.current = key;
          setCandlesByPair(next);
          return next;
        }
        return null;
      } catch {
        return null;
      }
    },
    []
  );

  const fetchLiveQuotes = useCallback(
    async (withHistory = false, overridePairs?: string[]) => {
      const pairs = overridePairs ?? stateRef.current.activePairs;
      const key = pairs.slice().sort().join(',');
      const qs = encodeURIComponent(pairs.join(','));
      try {
        let baseHistory = stateRef.current.candlesByPair;
        if (withHistory || historyLoadedKeyRef.current !== key) {
          const loaded = await loadHistory(pairs);
          if (loaded) baseHistory = loaded;
        }

        const resp = await fetch(`/api/forex/quotes?pairs=${qs}`);
        const contentType = resp.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          setLiveQuotes({});
          setLiveFeed({
            source: 'error',
            configured: false,
            updatedAt: Date.now(),
            message: `Resposta inválida da API (/api/forex/quotes · HTTP ${resp.status}).`,
          });
          return;
        }
        const data = (await resp.json()) as {
          source: 'fastforex' | 'unconfigured' | 'error';
          configured: boolean;
          updatedAt: number;
          quotes: Partial<Record<PairSymbol, number>>;
          message?: string;
        };

        if (
          data.source === 'fastforex' &&
          data.quotes &&
          Object.keys(data.quotes).length > 0
        ) {
          setLiveQuotes(data.quotes);
          setLiveFeed({
            source: 'fastforex',
            configured: true,
            updatedAt: data.updatedAt,
          });

          const nextCandles: Record<PairSymbol, Candle[]> = { ...baseHistory };
          for (const pair of pairs) {
            const q = data.quotes[pair];
            if (!q) continue;
            nextCandles[pair] = applyLiveQuoteToCandles(
              nextCandles[pair] ?? [],
              pair,
              q,
              data.updatedAt
            );
          }
          setCandlesByPair(nextCandles);
          processMarketTick(data.quotes, nextCandles, data.updatedAt);
        } else {
          setLiveQuotes({});
          setLiveFeed({
            source: data.source === 'unconfigured' ? 'unconfigured' : 'error',
            configured: Boolean(data.configured),
            updatedAt: data.updatedAt ?? Date.now(),
            message: data.message,
          });
        }
      } catch {
        setLiveQuotes({});
        setLiveFeed({
          source: 'error',
          configured: false,
          updatedAt: Date.now(),
          message: 'Sem ligação ao servidor /api/forex/quotes.',
        });
      }
    },
    [loadHistory, processMarketTick]
  );

  // Fetch real FastForex history + quotes once signed in and trial active (or when user updates pair list)
  useEffect(() => {
    if (!authUser || !profile || trialExpired) return;
    void fetchLiveQuotes(true, activePairs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.uid, Boolean(profile), trialExpired, pairsQueryKey]);

  // Poll live quotes cleanly from server (15s when bot running, 30s idle)
  useEffect(() => {
    if (!authUser || !profile || trialExpired) return;
    const intervalMs = botRunning ? 15000 : 30000;
    const timer = window.setInterval(() => {
      void fetchLiveQuotes(false);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [authUser, profile, trialExpired, botRunning, fetchLiveQuotes]);

  const handleSavePreferences = useCallback(
    async (next: UserPreferencesDoc) => {
      setUserPrefs(next);
      if (next.pairs.length > 0 && !next.pairs.includes(selectedPair)) {
        setSelectedPair(next.pairs[0]);
      }
      if (authUser) {
        try {
          const saved = await saveUserPreferences(authUser.uid, next);
          setUserPrefs(saved);
          void fetchLiveQuotes(true, saved.pairs);
          appendLog({
            level: 'info',
            message: `Preferências guardadas (${saved.pairs.length} pares · ${saved.enabledIndicators.length} indicadores).`,
          });
        } catch {
          void fetchLiveQuotes(true, next.pairs);
        }
      }
    },
    [authUser, selectedPair, fetchLiveQuotes, appendLog]
  );

  const handleChangeSignalMode = useCallback(
    (mode: SignalMode) => {
      setUserPrefs((prev) => {
        const next = { ...prev, signalMode: mode };
        if (authUser) {
          void saveUserPreferences(authUser.uid, next).catch(() => undefined);
        }
        return next;
      });
    },
    [authUser]
  );

  const handleSignOut = useCallback(async () => {
    setBotRunning(false);
    await signOut(auth);
  }, []);

  const unrealizedPnl = useMemo(() => {
    return Number(
      openPositions
        .reduce(
          (sum, p) =>
            sum +
            calculateUnrealizedPnL(
              p.pair,
              p.side,
              p.lots,
              p.entryPrice,
              p.currentPrice
            ).pnlUsd,
          0
        )
        .toFixed(2)
    );
  }, [openPositions]);

  const equity = Number((account.balance + unrealizedPnl).toFixed(2));

  const botBlockedReason = useMemo(() => {
    const dailyLossPct =
      account.dayStartBalance > 0
        ? ((account.dayStartBalance - equity) / account.dayStartBalance) * 100
        : 0;
    if (dailyLossPct >= risk.maxDailyLossPct) {
      return `Perda diária ${dailyLossPct.toFixed(2)}% atingiu o limite (${risk.maxDailyLossPct.toFixed(1)}%).`;
    }
    const ddPct =
      account.peakEquity > 0
        ? ((account.peakEquity - equity) / account.peakEquity) * 100
        : 0;
    if (ddPct >= risk.maxDrawdownPct) {
      return `Drawdown ${ddPct.toFixed(2)}% atingiu o limite (${risk.maxDrawdownPct.toFixed(1)}%).`;
    }
    return null;
  }, [account, equity, risk]);

  const handleManualOrder = useCallback(
    (params: {
      pair: PairSymbol;
      side: OrderSide;
      lots: number;
      stopLossPips: number;
      takeProfitPips: number;
      reason?: string;
    }) => {
      const spec = getPairSpec(params.pair);
      const basePrice =
        liveQuotes[params.pair] ??
        candlesByPair[params.pair]?.[candlesByPair[params.pair].length - 1]?.close;
      if (!basePrice || basePrice <= 0) return;

      const spreadPrice = spec.baseSpreadPips * spec.pipSize;
      const entry =
        params.side === 'BUY'
          ? roundPrice(basePrice + spreadPrice / 2, spec.decimals)
          : roundPrice(basePrice - spreadPrice / 2, spec.decimals);
      const slDist = params.stopLossPips * spec.pipSize;
      const tpDist = params.takeProfitPips * spec.pipSize;
      const stopLoss = roundPrice(
        params.side === 'BUY' ? entry - slDist : entry + slDist,
        spec.decimals
      );
      const takeProfit = roundPrice(
        params.side === 'BUY' ? entry + tpDist : entry - tpDist,
        spec.decimals
      );

      const newPos: OpenPosition = {
        id: `man-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pair: params.pair,
        side: params.side,
        lots: params.lots,
        entryPrice: entry,
        currentPrice: basePrice,
        stopLoss,
        takeProfit,
        initialStopLoss: stopLoss,
        openTime: Date.now(),
        strategyId: 'manual',
        strategyName: params.reason ? 'Sinal Consenso' : 'Manual',
        swapUsd: 0,
        commissionUsd: Number((params.lots * risk.commissionPerLotUsd).toFixed(2)),
        breakEvenMoved: false,
        entryReason: params.reason ?? 'Ordem manual',
      };

      setOpenPositions((prev) => [newPos, ...prev]);
      appendLog({
        level: 'trade',
        pair: params.pair,
        strategyName: newPos.strategyName,
        message: `${params.side === 'BUY' ? 'COMPRA' : 'VENDA'} ${params.lots.toFixed(2)} em ${entry.toFixed(spec.decimals)} · SL ${stopLoss.toFixed(spec.decimals)} · TP ${takeProfit.toFixed(spec.decimals)}`,
      });
    },
    [candlesByPair, liveQuotes, risk.commissionPerLotUsd, appendLog]
  );

  const handleClosePosition = useCallback(
    (id: string) => {
      const target = openPositions.find((p) => p.id === id);
      if (!target) return;
      const closed = closePositionInternal(
        target,
        target.currentPrice,
        'Manual',
        Date.now()
      );
      setOpenPositions((prev) => prev.filter((p) => p.id !== id));
      setClosedTrades((prev) => [closed, ...prev]);
      setAccount((prev) => {
        const balance = Number((prev.balance + closed.netPnlUsd).toFixed(2));
        return { ...prev, balance, peakEquity: Math.max(prev.peakEquity, balance) };
      });
      appendLog({
        level: 'trade',
        pair: target.pair,
        strategyName: target.strategyName,
        message: `Fechada manualmente (${closed.pips >= 0 ? '+' : ''}${closed.pips.toFixed(1)}p).`,
      });
    },
    [openPositions, closePositionInternal, appendLog]
  );

  const handleCloseAll = useCallback(() => {
    if (openPositions.length === 0) return;
    const now = Date.now();
    const closedList = openPositions.map((p) =>
      closePositionInternal(p, p.currentPrice, 'Manual', now)
    );
    const totalDelta = closedList.reduce((s, t) => s + t.netPnlUsd, 0);
    setOpenPositions([]);
    setClosedTrades((prev) => [...closedList, ...prev]);
    setAccount((prev) => {
      const balance = Number((prev.balance + totalDelta).toFixed(2));
      return { ...prev, balance, peakEquity: Math.max(prev.peakEquity, balance) };
    });
    appendLog({
      level: 'info',
      message: `${closedList.length} posições fechadas.`,
    });
  }, [openPositions, closePositionInternal, appendLog]);

  const handleSaveStrategy = useCallback(
    (updated: StrategyConfig) => {
      setStrategies((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s))
      );
      appendLog({
        level: 'info',
        strategyName: updated.name,
        message: `Atualizada (${STRATEGY_ARCHETYPE_LABELS[updated.archetype]}).`,
      });
    },
    [appendLog]
  );

  const handleCreateStrategy = useCallback((): string => {
    const id = `strat-${Date.now()}`;
    const template: StrategyConfig = {
      id,
      name: `Estratégia ${strategies.length + 1}`,
      archetype: 'ema_adx',
      description: '',
      enabled: false,
      timeframe: 'D1',
      pairs: activePairs.slice(0, 2),
      riskMultiplier: 1.0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      params: {
        emaFast: userPrefs.indicatorConfig.emaFast,
        emaSlow: userPrefs.indicatorConfig.emaSlow,
        emaFilter: userPrefs.indicatorConfig.emaMacro,
        rsiPeriod: userPrefs.indicatorConfig.rsiPeriod,
        rsiOversold: userPrefs.indicatorConfig.rsiOversold,
        rsiOverbought: userPrefs.indicatorConfig.rsiOverbought,
        bbPeriod: userPrefs.indicatorConfig.bbPeriod,
        bbStdDev: userPrefs.indicatorConfig.bbStdDev,
        atrPeriod: 14,
        atrStopMult: 1.5,
        atrTakeMult: 3.0,
        adxPeriod: 14,
        adxMin: 18,
        macdFast: userPrefs.indicatorConfig.macdFast,
        macdSlow: userPrefs.indicatorConfig.macdSlow,
        macdSignal: userPrefs.indicatorConfig.macdSignal,
        breakoutLookback: 20,
        useTrendFilter: true,
        maxSpreadPips: 2.5,
        sessions: ['Londres', 'Nova York'],
      },
    };
    setStrategies((prev) => [...prev, template]);
    return id;
  }, [strategies.length, activePairs, userPrefs.indicatorConfig]);

  const handleDuplicateStrategy = useCallback(
    (id: string): string => {
      const source = strategies.find((s) => s.id === id);
      const newId = `strat-${Date.now()}`;
      if (!source) return id;
      const copy: StrategyConfig = {
        ...structuredClone(source),
        id: newId,
        name: `${source.name} (Cópia)`,
        enabled: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setStrategies((prev) => [...prev, copy]);
      return newId;
    },
    [strategies]
  );

  const handleDeleteStrategy = useCallback((id: string) => {
    setStrategies((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleApplyOptimizedParams = useCallback(
    (strategyId: string, patch: Partial<StrategyConfig['params']>) => {
      setStrategies((prev) =>
        prev.map((s) =>
          s.id === strategyId
            ? { ...s, params: { ...s.params, ...patch }, updatedAt: Date.now() }
            : s
        )
      );
      appendLog({
        level: 'info',
        message: 'Parâmetros otimizados aplicados.',
      });
    },
    [appendLog]
  );

  const handleUpdateCapital = useCallback(
    (capital: number) => {
      setAccount(createEmptyAccountState(capital));
      appendLog({
        level: 'info',
        message: `Capital base atualizado para $${capital.toLocaleString('pt-BR')}.`,
      });
    },
    [appendLog]
  );

  const handleClearHistory = useCallback(() => {
    setBotRunning(false);
    setOpenPositions([]);
    setClosedTrades([]);
    setEventLogs([]);
    setAccount((prev) => createEmptyAccountState(prev.initialBalance || INITIAL_BALANCE));
    setRisk(DEFAULT_RISK_CONFIG);
  }, []);

  // Auth loading gate
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0b0f14] text-[#e5ebf3] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-sm text-[#8b9bb0]">
          <div className="w-6 h-6 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
          <span>A iniciar MesaFX...</span>
        </div>
      </div>
    );
  }

  // Unauthenticated gate → beautiful login/register screen
  if (!authUser) {
    return <AuthView />;
  }

  if (profileError || !profile) {
    return (
      <div className="min-h-screen bg-[#0b0f14] text-[#e5ebf3] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-[#11161e] border border-[#202a38] rounded-md p-6 text-center space-y-4">
          <h2 className="font-display text-lg font-semibold">Erro ao carregar conta</h2>
          <p className="text-xs text-[#8b9bb0] leading-relaxed">
            {profileError ?? 'Tente sair e entrar novamente.'}
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => loadAccountData(authUser)}
              className="w-full py-2.5 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Tentar novamente
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full py-2.5 bg-[#161d27] hover:bg-[#1e2736] border border-[#2a384c] text-[#e5ebf3] text-xs font-semibold rounded-md cursor-pointer"
            >
              Voltar ao login
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeStrategiesCount = strategies.filter((s) => s.enabled).length;

  return (
    <div className="min-h-screen flex bg-[#0b0f14] text-[#e5ebf3]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        botRunning={botRunning}
        activeStrategiesCount={activeStrategiesCount}
        openPositionsCount={openPositions.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        profile={profile}
        remainingMs={remainingMs}
        isAdmin={isAdminUser}
        onOpenPaywall={() => setPaywallOpen(true)}
        onSignOut={() => void handleSignOut()}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeView={activeView}
          botRunning={botRunning}
          onToggleBot={() => {
            if (trialExpired) {
              setPaywallOpen(true);
              return;
            }
            setBotRunning((r) => {
              const next = !r;
              appendLog({
                level: 'info',
                message: next ? 'Bot iniciado.' : 'Bot pausado.',
              });
              return next;
            });
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeView === 'signals' && (
            <SignalsView
              activePairs={activePairs}
              signalUserConfig={signalUserConfig}
              candlesByPair={candlesByPair}
              liveQuotes={liveQuotes}
              liveFeed={liveFeed}
              signalMode={signalMode}
              onChangeSignalMode={handleChangeSignalMode}
              account={account}
              risk={risk}
              soundEnabled={soundEnabled}
              onToggleSound={() => setSoundEnabled((s) => !s)}
              onRefreshFeed={() => void fetchLiveQuotes(true)}
              onOpenAiAnalyzer={() => setActiveView('ai')}
              onOpenCustomize={() => setActiveView('customize')}
              onSelectPairForChart={(pair) => {
                setSelectedPair(pair);
                setActiveView('dashboard');
              }}
              onExecuteSignal={(params) => {
                handleManualOrder(params);
              }}
            />
          )}

          {activeView === 'deriv' && <DerivBotView />}

          {activeView === 'ai' && <ChartAnalyzerView />}

          {activeView === 'dashboard' && (
            <DashboardView
              activePairs={activePairs}
              signalUserConfig={signalUserConfig}
              selectedPair={selectedPair}
              onSelectPair={setSelectedPair}
              candlesByPair={candlesByPair}
              account={account}
              equity={equity}
              unrealizedPnl={unrealizedPnl}
              openPositions={openPositions}
              closedTrades={closedTrades}
              risk={risk}
              onRefreshFeed={() => void fetchLiveQuotes(true)}
              onClosePosition={handleClosePosition}
              onCloseAllPositions={handleCloseAll}
              onOpenManualOrder={(p) => handleManualOrder(p)}
              botBlockedReason={botBlockedReason}
              liveQuotes={liveQuotes}
              liveFeed={liveFeed}
              signalMode={signalMode}
            />
          )}

          {activeView === 'customize' && (
            <CustomizeView
              preferences={userPrefs}
              onSavePreferences={handleSavePreferences}
            />
          )}

          {activeView === 'strategies' && (
            <StrategiesView
              activePairs={activePairs}
              strategies={strategies}
              onSaveStrategy={handleSaveStrategy}
              onCreateStrategy={handleCreateStrategy}
              onDuplicateStrategy={handleDuplicateStrategy}
              onDeleteStrategy={handleDeleteStrategy}
              onRunBacktestFor={(id) => {
                setBacktestTargetId(id);
                setActiveView('backtest');
              }}
            />
          )}

          {activeView === 'backtest' && (
            <BacktestView
              activePairs={activePairs}
              strategies={strategies}
              initialStrategyId={backtestTargetId}
              candlesByPair={candlesByPair}
              liveFeed={liveFeed}
              onRefreshFeed={() => void fetchLiveQuotes(true)}
              onApplyOptimizedParams={handleApplyOptimizedParams}
            />
          )}

          {activeView === 'risk' && (
            <RiskView
              activePairs={activePairs}
              risk={risk}
              onSaveRisk={(nextRisk) => {
                setRisk(nextRisk);
                appendLog({
                  level: 'info',
                  message: `Risco atualizado (${nextRisk.riskPerTradePct}% · dia ${nextRisk.maxDailyLossPct}%).`,
                });
              }}
              account={account}
              equity={equity}
              openPositions={openPositions}
              candlesByPair={candlesByPair}
              liveQuotes={liveQuotes}
              onUpdateCapital={handleUpdateCapital}
              onClearHistory={handleClearHistory}
            />
          )}

          {activeView === 'history' && (
            <HistoryView
              activePairs={activePairs}
              closedTrades={closedTrades}
              eventLogs={eventLogs}
            />
          )}

          {activeView === 'admin' && isAdminUser && (
            <AdminView
              currentUserEmail={authUser.email ?? ''}
              emailVerified={Boolean(authUser.emailVerified)}
            />
          )}
        </main>
      </div>

      {/* M-Pesa 1200 MT Paywall — locked automatically when 40-min free trial expires */}
      {(trialExpired || paywallOpen) && (
        <PaywallView
          profile={profile}
          remainingMs={remainingMs}
          locked={trialExpired}
          onClose={trialExpired ? undefined : () => setPaywallOpen(false)}
          onSignOut={() => void handleSignOut()}
        />
      )}
    </div>
  );
}
