import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Pause,
  Play,
  Plug,
  Power,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  computeMartingalePlan,
  computeNextDerivStake,
  DEFAULT_DERIV_CONFIG,
  DERIV_STRATEGIES,
  DERIV_SYMBOLS,
  DerivBotConfig,
  DerivContractType,
  DerivDurationUnit,
  DerivStrategyMode,
  evaluateDerivSignal,
  getDerivStrategyMeta,
  getDerivSymbolSpec,
  rankDerivStrategies,
} from '../engine/deriv';
import { calcEMA } from '../engine/indicators';
import {
  DerivAccountInfo,
  DerivOAuthConfig,
  DerivOpenContract,
  DerivWsClient,
  fetchDerivOAuthConfig,
  fetchDerivOAuthUrl,
  fetchDerivSessionStatus,
  logoutDerivOAuth,
  saveDerivPatSession,
} from '../services/derivClient';

interface DerivClosedEntry {
  contractId: number;
  symbol: string;
  contractType: string;
  stake: number;
  profit: number;
  closedAt: number;
}

// Non-sensitive user preferences only — tokens are NEVER stored in localStorage.
const PREFS_STORAGE_KEY = 'mesafx_deriv_prefs_v1';

interface StoredDerivPrefs {
  appId?: string;
  lastAccountId?: string;
  config?: Partial<DerivBotConfig>;
  rememberLogin?: boolean;
}

function loadStoredPrefs(): StoredDerivPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as StoredDerivPrefs) : {};
  } catch {
    return {};
  }
}

function saveStoredPrefs(prefs: StoredDerivPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function sanitizeConfig(partial?: Partial<DerivBotConfig>): DerivBotConfig {
  const validStrategies = new Set<DerivStrategyMode>(DERIV_STRATEGIES.map((s) => s.id));
  const merged = { ...DEFAULT_DERIV_CONFIG, ...(partial ?? {}) };
  return {
    symbol: typeof merged.symbol === 'string' && merged.symbol ? merged.symbol : DEFAULT_DERIV_CONFIG.symbol,
    strategy: validStrategies.has(merged.strategy) ? merged.strategy : DEFAULT_DERIV_CONFIG.strategy,
    stake: Math.max(0.35, Number(merged.stake) || DEFAULT_DERIV_CONFIG.stake),
    duration: Math.max(1, Math.floor(Number(merged.duration) || DEFAULT_DERIV_CONFIG.duration)),
    durationUnit: merged.durationUnit === 'm' ? 'm' : 't',
    takeProfitSession: Math.max(0, Number(merged.takeProfitSession) || 0),
    stopLossSession: Math.max(0, Number(merged.stopLossSession) || 0),
    cooldownSeconds: Math.max(
      0,
      Math.min(
        300,
        Number.isFinite(Number(merged.cooldownSeconds))
          ? Math.floor(Number(merged.cooldownSeconds))
          : DEFAULT_DERIV_CONFIG.cooldownSeconds
      )
    ),
    maxConsecutiveLosses: Math.max(0, Math.min(20, Math.floor(Number(merged.maxConsecutiveLosses) ?? 3))),
    minConfidence: Math.max(50, Math.min(95, Math.floor(Number(merged.minConfidence) || 65))),
    martingaleEnabled: Boolean(merged.martingaleEnabled),
    martingaleMultiplier: Math.max(1.1, Math.min(3, Number(merged.martingaleMultiplier) || 2)),
    martingaleMaxSteps: Math.max(1, Math.min(4, Math.floor(Number(merged.martingaleMaxSteps) || 2))),
  };
}

function formatTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('pt-PT', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '--:--:--';
  }
}

function LiveTickChart({ prices, decimals }: { prices: number[]; decimals: number }) {
  const slice = prices.slice(-60);
  if (slice.length < 2) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-[#73849b] bg-[#0b0f14] border border-[#202a38] rounded-md">
        A aguardar ticks reais da Deriv...
      </div>
    );
  }

  const fastAll = calcEMA(prices, 7);
  const slowAll = calcEMA(prices, 18);
  const fastSlice = fastAll.slice(-60);
  const slowSlice = slowAll.slice(-60);

  const numericVals: number[] = [...slice];
  for (const v of fastSlice) if (v !== null) numericVals.push(v);
  for (const v of slowSlice) if (v !== null) numericVals.push(v);

  const minVal = Math.min(...numericVals);
  const maxVal = Math.max(...numericVals);
  const range = Math.max(maxVal - minVal, 1e-8);

  const width = 640;
  const height = 200;
  const padX = 8;
  const padY = 14;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const toX = (i: number) => padX + (i / Math.max(1, slice.length - 1)) * innerW;
  const toY = (v: number) => padY + (1 - (v - minVal) / range) * innerH;

  const pricePath = slice
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(' ');

  const buildEmaPath = (arr: (number | null)[]) => {
    let d = '';
    arr.forEach((v, i) => {
      if (v === null) return;
      d += `${d ? 'L' : 'M'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`;
    });
    return d;
  };

  const fastPath = buildEmaPath(fastSlice);
  const slowPath = buildEmaPath(slowSlice);
  const lastPrice = slice[slice.length - 1];
  const prevPrice = slice[slice.length - 2];
  const rising = lastPrice >= prevPrice;

  return (
    <div className="bg-[#0b0f14] border border-[#202a38] rounded-md p-3 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-3 text-[11px] text-[#8b9bb0]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-0.5 bg-[#e5ebf3] inline-block" /> Preço
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-0.5 bg-[#3b82f6] inline-block" /> EMA 7
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-0.5 bg-[#d97706] inline-block" /> EMA 18
          </span>
        </div>
        <span
          className={`font-mono tabular-nums font-semibold ${
            rising ? 'text-[#22c55e]' : 'text-[#ef4444]'
          }`}
        >
          {lastPrice.toFixed(decimals)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 overflow-visible"
        role="img"
        aria-label="Gráfico de ticks em tempo real da Deriv"
      >
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke="#1a222d" strokeDasharray="3 3" />
        <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} stroke="#1a222d" strokeDasharray="3 3" />
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#1a222d" strokeDasharray="3 3" />
        {slowPath && <path d={slowPath} fill="none" stroke="#d97706" strokeWidth="1.5" />}
        {fastPath && <path d={fastPath} fill="none" stroke="#3b82f6" strokeWidth="1.5" />}
        <path d={pricePath} fill="none" stroke="#e5ebf3" strokeWidth="1.75" />
        <circle
          cx={toX(slice.length - 1)}
          cy={toY(lastPrice)}
          r="3.5"
          fill={rising ? '#22c55e' : '#ef4444'}
        />
      </svg>
    </div>
  );
}

export function DerivBotView() {
  const initialPrefs = useMemo(() => loadStoredPrefs(), []);

  // Auth mode: OAuth 2.0 PKCE, Token PAT cookie, or 1-click live Deriv public ticks simulation
  const [authTab, setAuthTab] = useState<'oauth' | 'pat'>('pat');
  const [authTabManuallyPicked, setAuthTabManuallyPicked] = useState(false);
  const [authMethod, setAuthMethod] = useState<'oauth' | 'pat' | 'sim' | null>(null);
  const [sessionRemembered, setSessionRemembered] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [oauthConfig, setOauthConfig] = useState<DerivOAuthConfig | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Token only held in React input state briefly on submit; remembered securely via HttpOnly cookie
  const [token, setToken] = useState('');
  const [appId, setAppId] = useState(initialPrefs.appId || '');
  const [rememberLogin, setRememberLogin] = useState(initialPrefs.rememberLogin !== false);
  const [showToken, setShowToken] = useState(false);

  const [connState, setConnState] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [accounts, setAccounts] = useState<DerivAccountInfo[]>([]);
  const [account, setAccount] = useState<DerivAccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<DerivBotConfig>(() => sanitizeConfig(initialPrefs.config));
  const [autoRunning, setAutoRunning] = useState(false);
  const [realAccountAck, setRealAccountAck] = useState(false);
  const [orderBusy, setOrderBusy] = useState(false);

  const [ticks, setTicks] = useState<number[]>([]);
  const [openContract, setOpenContract] = useState<DerivOpenContract | null>(null);
  const [closedHistory, setClosedHistory] = useState<DerivClosedEntry[]>([]);
  const [lossStreak, setLossStreak] = useState(0);
  const [sessionProfit, setSessionProfit] = useState(0);
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  const [lastOrderAtMs, setLastOrderAtMs] = useState(0);
  const [cooldownLeftSec, setCooldownLeftSec] = useState(0);
  const [cooldownTick, setCooldownTick] = useState(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const clientRef = useRef<DerivWsClient | null>(null);
  const popupRef = useRef<Window | null>(null);
  const popupTimerRef = useRef<number | null>(null);
  const settledIdsRef = useRef<Set<number>>(new Set());
  const orderInFlightRef = useRef(false);
  const manualDisconnectRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const simContractRef = useRef<{
    contractId: number;
    symbol: string;
    contractType: DerivContractType;
    stake: number;
    payout: number;
    entrySpot: number;
    ticksLeft: number;
    durationUnit: DerivDurationUnit;
    endsAtMs: number;
  } | null>(null);
  const simIdCounterRef = useRef(1000);
  const feedRequestIdRef = useRef(0);
  const ticksRef = useRef<number[]>([]);
  ticksRef.current = ticks;

  const latestRef = useRef({
    account,
    config,
    autoRunning,
    openContract,
    lossStreak,
    sessionProfit,
    lastOrderAtMs,
    authMethod,
    appId,
    rememberLogin,
  });
  latestRef.current = {
    account,
    config,
    autoRunning,
    openContract,
    lossStreak,
    sessionProfit,
    lastOrderAtMs,
    authMethod,
    appId,
    rememberLogin,
  };

  // Persist non-sensitive preferences automatically
  useEffect(() => {
    saveStoredPrefs({
      appId: appId.trim() || undefined,
      lastAccountId: account?.loginid || loadStoredPrefs().lastAccountId,
      config,
      rememberLogin,
    });
  }, [appId, account?.loginid, config, rememberLogin]);

  // Live cooldown countdown ticker
  useEffect(() => {
    if (!lastOrderAtMs || config.cooldownSeconds <= 0) {
      setCooldownLeftSec(0);
      return;
    }
    const update = () => {
      const targetMs = lastOrderAtMs + Math.max(0, config.cooldownSeconds) * 1000;
      const rem = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setCooldownLeftSec(rem);
    };
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [lastOrderAtMs, config.cooldownSeconds]);

  const symbolSpec = useMemo(() => getDerivSymbolSpec(config.symbol), [config.symbol]);
  const strategyMeta = useMemo(() => getDerivStrategyMeta(config.strategy), [config.strategy]);
  const signal = useMemo(
    () => evaluateDerivSignal(ticks, config.strategy),
    [ticks, config.strategy]
  );
  const nextStake = useMemo(
    () => computeNextDerivStake(config.stake, lossStreak, config),
    [config, lossStreak]
  );
  const martingalePlan = useMemo(
    () => computeMartingalePlan(config.stake, config),
    [config]
  );
  const strategyRanking = useMemo(
    () => rankDerivStrategies(ticks, config.durationUnit === 't' ? config.duration : 5),
    [ticks, config.duration, config.durationUnit]
  );
  const bestRankedStrategy = useMemo(
    () => strategyRanking.find((r) => r.winRatePct !== null && r.total >= 2) ?? null,
    [strategyRanking]
  );

  const loadSymbolFeed = useCallback(async (symbol: string) => {
    const client = clientRef.current;
    if (!client?.isOpen()) return;
    const reqId = ++feedRequestIdRef.current;
    setTicks([]);
    try {
      const history = await client.subscribeTicksWithHistory(symbol, 90);
      if (feedRequestIdRef.current !== reqId) return;
      setTicks((prev) => (prev.length > history.length ? prev : history));
    } catch (err) {
      if (feedRequestIdRef.current !== reqId) return;
      setError(err instanceof Error ? err.message : 'Falha ao carregar ticks da Deriv.');
    }
  }, []);

  const resetSessionStats = useCallback(() => {
    setSessionProfit(0);
    setWins(0);
    setLosses(0);
    setLossStreak(0);
    setClosedHistory([]);
    settledIdsRef.current.clear();
    if (latestRef.current.authMethod === 'sim') {
      setAccount((prev) => (prev ? { ...prev, balance: 10000 } : prev));
    }
    setNotice('Estatísticas da sessão zeradas.');
  }, []);

  const executeOrder = useCallback(
    async (side: DerivContractType, sourceLabel: string) => {
      const client = clientRef.current;
      const { account: acc, config: cfg, lossStreak: streak } = latestRef.current;
      if (!client?.isOpen() || !acc) {
        setError('Ligue primeiro à sua conta Deriv.');
        return;
      }
      if (orderInFlightRef.current || latestRef.current.openContract) {
        return;
      }

      const stake = computeNextDerivStake(cfg.stake, streak, cfg);
      if (stake > acc.balance) {
        setAutoRunning(false);
        setError(
          `Saldo insuficiente (${acc.balance.toFixed(2)} ${acc.currency}) para entrada de ${stake.toFixed(2)}.`
        );
        return;
      }

      // Simulation mode: real live Deriv entry spot & real-tick settlement
      if (latestRef.current.authMethod === 'sim') {
        const currentPrices = ticksRef.current;
        const entrySpot = currentPrices[currentPrices.length - 1];
        if (!entrySpot) {
          setError('Aguarde o primeiro tick real da Deriv para entrar.');
          return;
        }
        const contractId = simIdCounterRef.current++;
        const payout = Number((stake * 1.88).toFixed(2));
        const duration = Math.max(1, Math.floor(cfg.duration));
        simContractRef.current = {
          contractId,
          symbol: cfg.symbol,
          contractType: side,
          stake,
          payout,
          entrySpot,
          ticksLeft: cfg.durationUnit === 't' ? duration : 0,
          durationUnit: cfg.durationUnit,
          endsAtMs: cfg.durationUnit === 'm' ? Date.now() + duration * 60_000 : 0,
        };
        setLastOrderAtMs(Date.now());
        setLastLatencyMs(1);
        setOpenContract({
          contractId,
          symbol: cfg.symbol,
          contractType: side,
          buyPrice: stake,
          payout,
          entrySpot,
          currentSpot: entrySpot,
          profit: 0,
          isSold: false,
          status: 'open',
        });
        setNotice(
          `${sourceLabel} (SIM): ${side === 'CALL' ? 'COMPRA (CALL)' : 'VENDA (PUT)'} ${stake.toFixed(2)} USD em ${cfg.symbol} (#${contractId}).`
        );
        return;
      }

      orderInFlightRef.current = true;
      setOrderBusy(true);
      setError(null);
      setNotice(null);

      try {
        const res = await client.buyRiseFallContract({
          symbol: cfg.symbol,
          contractType: side,
          stake,
          currency: acc.currency,
          duration: cfg.duration,
          durationUnit: cfg.durationUnit,
        });
        setLastOrderAtMs(Date.now());
        setLastLatencyMs(res.latencyMs);
        setOpenContract({
          contractId: res.contractId,
          symbol: cfg.symbol,
          contractType: side,
          buyPrice: res.buyPrice,
          payout: res.payout,
          entrySpot: null,
          currentSpot: null,
          profit: 0,
          isSold: false,
          status: 'open',
        });
        setNotice(
          `${sourceLabel}: ${side === 'CALL' ? 'COMPRA (CALL)' : 'VENDA (PUT)'} ${res.buyPrice.toFixed(2)} ${acc.currency} em ${cfg.symbol} (#${res.contractId}) · ${res.latencyMs} ms.`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao executar contrato na Deriv.';
        setError(msg);
        if (sourceLabel === 'Auto') {
          setAutoRunning(false);
        }
      } finally {
        orderInFlightRef.current = false;
        setOrderBusy(false);
      }
    },
    []
  );

  const handleContractUpdate = useCallback((contract: DerivOpenContract) => {
    if (!contract.isSold) {
      setOpenContract(contract);
      return;
    }

    if (settledIdsRef.current.has(contract.contractId)) return;
    settledIdsRef.current.add(contract.contractId);

    setOpenContract(null);
    const profit = Number(contract.profit.toFixed(2));
    const isWin = profit > 0;

    setClosedHistory((prev) => [
      {
        contractId: contract.contractId,
        symbol: contract.symbol || latestRef.current.config.symbol,
        contractType: contract.contractType,
        stake: contract.buyPrice,
        profit,
        closedAt: Date.now(),
      },
      ...prev.slice(0, 49),
    ]);

    const nextLossStreak = isWin ? 0 : latestRef.current.lossStreak + 1;
    if (isWin) {
      setWins((w) => w + 1);
      setLossStreak(0);
    } else {
      setLosses((l) => l + 1);
      setLossStreak(nextLossStreak);
    }

    const updatedProfit = Number((latestRef.current.sessionProfit + profit).toFixed(2));
    setSessionProfit(updatedProfit);

    const { takeProfitSession, stopLossSession, maxConsecutiveLosses } = latestRef.current.config;
    if (takeProfitSession > 0 && updatedProfit >= takeProfitSession) {
      setAutoRunning(false);
      setNotice(`Meta de lucro atingida (+${updatedProfit.toFixed(2)}). Bot pausado automaticamente.`);
    } else if (stopLossSession > 0 && updatedProfit <= -stopLossSession) {
      setAutoRunning(false);
      setError(`Limite de perda atingido (${updatedProfit.toFixed(2)}). Bot pausado automaticamente.`);
    } else if (maxConsecutiveLosses > 0 && nextLossStreak >= maxConsecutiveLosses) {
      setAutoRunning(false);
      setError(
        `Proteção ativada: ${nextLossStreak} perdas seguidas. Bot pausado automaticamente.`
      );
    } else {
      setNotice(
        `Contrato #${contract.contractId} fechado: ${profit >= 0 ? '+' : ''}${profit.toFixed(2)}.`
      );
    }
  }, []);

  const createClient = useCallback(
    () =>
      new DerivWsClient({
        onStatus: (st) => {
          if (st === 'disconnected') {
            setAutoRunning(false);
            if (!manualDisconnectRef.current && latestRef.current.account && reconnectAttemptsRef.current < 3) {
              const attempt = reconnectAttemptsRef.current + 1;
              reconnectAttemptsRef.current = attempt;
              setConnState('connecting');
              setNotice(`Ligação interrompida. A reconectar automaticamente (${attempt}/3)...`);
              if (reconnectTimerRef.current !== null) {
                window.clearTimeout(reconnectTimerRef.current);
              }
              reconnectTimerRef.current = window.setTimeout(() => {
                const target = latestRef.current.account;
                const client = clientRef.current;
                if (!target || !client || manualDisconnectRef.current) return;
                const activeMethod = latestRef.current.authMethod;
                if (activeMethod === 'sim') {
                  void client
                    .connectPublicFeed()
                    .then(() => {
                      reconnectAttemptsRef.current = 0;
                      setConnState('connected');
                      setNotice('Reconectado ao feed público de ticks reais da Deriv.');
                    })
                    .catch(() => {
                      setConnState('disconnected');
                      setError('Não foi possível reconectar ao feed da Deriv.');
                    });
                  return;
                }
                void client
                  .connectAccountViaOAuth(target)
                  .then((reconnected) => {
                    reconnectAttemptsRef.current = 0;
                    setAccount(reconnected);
                    setConnState('connected');
                    setNotice(`Reconectado à conta ${reconnected.loginid}.`);
                  })
                  .catch(() => {
                    setConnState('disconnected');
                    setError('Não foi possível reconectar automaticamente. Clique em Ligar.');
                  });
              }, attempt * 1500);
              return;
            }
            setConnState('disconnected');
          } else if (st === 'connecting') {
            setConnState('connecting');
          } else if (st === 'connected') {
            reconnectAttemptsRef.current = 0;
            setConnState('connected');
          }
        },
        onBalance: (balance, currency) => {
          if (latestRef.current.authMethod === 'sim') return;
          setAccount((prev) => (prev ? { ...prev, balance, currency } : prev));
        },
        onTick: (sym, quote) => {
          if (sym !== latestRef.current.config.symbol) return;
          setTicks((prev) => {
            const next = [...prev, quote];
            return next.length > 140 ? next.slice(next.length - 140) : next;
          });
          // Settle simulated contract against real incoming Deriv ticks
          const sim = simContractRef.current;
          if (sim && sim.symbol === sym && latestRef.current.authMethod === 'sim') {
            const isWin =
              sim.contractType === 'CALL' ? quote > sim.entrySpot : quote < sim.entrySpot;
            const floatingProfit = Number(
              (isWin ? sim.payout - sim.stake : -sim.stake).toFixed(2)
            );
            let expired = false;
            if (sim.durationUnit === 't') {
              sim.ticksLeft -= 1;
              expired = sim.ticksLeft <= 0;
            } else {
              expired = Date.now() >= sim.endsAtMs;
            }
            if (expired) {
              simContractRef.current = null;
              setAccount((prev) =>
                prev
                  ? { ...prev, balance: Math.max(0, Number((prev.balance + floatingProfit).toFixed(2))) }
                  : prev
              );
              handleContractUpdate({
                contractId: sim.contractId,
                symbol: sim.symbol,
                contractType: sim.contractType,
                buyPrice: sim.stake,
                payout: sim.payout,
                entrySpot: sim.entrySpot,
                currentSpot: quote,
                profit: floatingProfit,
                isSold: true,
                status: isWin ? 'won' : 'lost',
              });
            } else {
              setOpenContract({
                contractId: sim.contractId,
                symbol: sim.symbol,
                contractType: sim.contractType,
                buyPrice: sim.stake,
                payout: sim.payout,
                entrySpot: sim.entrySpot,
                currentSpot: quote,
                profit: floatingProfit,
                isSold: false,
                status: 'open',
              });
            }
          }
        },
        onContractUpdate: handleContractUpdate,
      }),
    [handleContractUpdate, loadSymbolFeed]
  );

  const pickPreferredAccount = (list: DerivAccountInfo[]): DerivAccountInfo => {
    const savedId = loadStoredPrefs().lastAccountId;
    if (savedId) {
      const savedMatch = list.find((a) => a.loginid === savedId);
      if (savedMatch) return savedMatch;
    }
    return list.find((a) => a.isVirtual) ?? list[0];
  };

  const connectViaServerSession = useCallback(
    async (
      mode: 'oauth' | 'pat',
      remembered: boolean,
      sessionAppId?: string | null,
      preloadedAccounts?: DerivAccountInfo[]
    ) => {
      manualDisconnectRef.current = false;
      reconnectAttemptsRef.current = 0;
      const client = createClient();
      clientRef.current = client;
      setConnState('connecting');
      setError(null);
      setNotice(null);

      try {
        const list = preloadedAccounts ?? (await client.listAccountsViaOAuth());
        setAccounts(list);
        const initialAcc = pickPreferredAccount(list);
        const connected = await client.connectAccountViaOAuth(initialAcc);
        setAccount(connected);
        setAuthMethod(mode);
        setSessionRemembered(remembered);
        if (sessionAppId) setAppId(sessionAppId);
        setRealAccountAck(false);
        setSessionProfit(0);
        setWins(0);
        setLosses(0);
        setLossStreak(0);
        setClosedHistory([]);
        settledIdsRef.current.clear();
        setToken(''); // Never keep raw token in JS memory after cookie is issued
        setNotice(
          `Ligado automaticamente (${mode === 'oauth' ? 'OAuth' : 'PAT'}) à conta ${connected.isVirtual ? 'Demo' : 'Real'} ${connected.loginid}.`
        );
      } catch (err) {
        client.disconnect();
        clientRef.current = null;
        setAccount(null);
        setAccounts([]);
        setAuthMethod(null);
        setSessionRemembered(false);
        setConnState('error');
        setError(err instanceof Error ? err.message : 'Falha ao iniciar sessão na Deriv.');
      } finally {
        setOauthBusy(false);
        setCheckingSession(false);
      }
    },
    [createClient, loadSymbolFeed]
  );

  // Check server config & existing encrypted HttpOnly session cookie on mount (auto-login!)
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [cfg, status] = await Promise.all([
          fetchDerivOAuthConfig().catch(() => null),
          fetchDerivSessionStatus(),
        ]);
        if (!active) return;
        setOauthConfig(cfg);
        if (status.appId) {
          setAppId(status.appId);
        }
        if (cfg && cfg.oauthConfigured && !authTabManuallyPicked) {
          setAuthTab('oauth');
        } else if (cfg && !cfg.oauthConfigured && !authTabManuallyPicked) {
          setAuthTab('pat');
        }
        try {
          const params = new URLSearchParams(window.location.search);
          const derivParam = params.get('deriv');
          if (derivParam === 'error') {
            setAuthTab('oauth');
            setError(params.get('msg') || 'Autenticação OAuth Deriv recusada.');
          }
          if (params.get('view') === 'deriv' || derivParam) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        } catch {
          // Ignore URL parse errors
        }
        if (status.connected) {
          await connectViaServerSession(status.mode ?? 'oauth', status.remembered, status.appId);
          return;
        }
      } finally {
        if (active) setCheckingSession(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectViaServerSession]);

  // Listen for OAuth popup completion strictly from the exact same origin
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;

      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
        popupTimerRef.current = null;
      }
      popupRef.current = null;

      if (data.type === 'DERIV_OAUTH_SUCCESS') {
        void connectViaServerSession('oauth', true);
      } else if (data.type === 'DERIV_OAUTH_ERROR') {
        setOauthBusy(false);
        setConnState('error');
        setError(data.error || 'Autenticação OAuth Deriv recusada.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [connectViaServerSession]);

  const handleOAuthLogin = async () => {
    setError(null);
    setNotice(null);
    setOauthBusy(true);

    let authUrl = '';
    try {
      authUrl = await fetchDerivOAuthUrl();
    } catch (err) {
      setOauthBusy(false);
      setError(err instanceof Error ? err.message : 'Não foi possível iniciar OAuth Deriv.');
      return;
    }

    const popup = window.open(
      authUrl,
      'deriv_oauth_popup',
      'width=560,height=720,menubar=no,toolbar=no,status=no'
    );
    if (!popup) {
      // Mobile / in-app browsers block popups — navigate directly and return to ?view=deriv
      window.location.href = authUrl;
      return;
    }
    popupRef.current = popup;

    if (popupTimerRef.current !== null) {
      window.clearInterval(popupTimerRef.current);
    }
    popupTimerRef.current = window.setInterval(() => {
      if (popup.closed) {
        if (popupTimerRef.current !== null) {
          window.clearInterval(popupTimerRef.current);
          popupTimerRef.current = null;
        }
        popupRef.current = null;
        setOauthBusy(false);
      }
    }, 500);
  };

  const handleConnectPat = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanToken = token.trim();
    const cleanAppId = appId.trim().replace(/[^a-zA-Z0-9_-]/g, '');

    if (!cleanToken) {
      setError('Cole o seu Token API (PAT) da Deriv para ligar.');
      return;
    }
    if (!cleanAppId) {
      setError(
        'Informe também o App ID da sua app Deriv (obrigatório para tokens PAT em api.derivws.com).'
      );
      return;
    }

    setConnState('connecting');
    try {
      const saved = await saveDerivPatSession(cleanToken, cleanAppId, rememberLogin);
      await connectViaServerSession('pat', saved.remembered, saved.appId, saved.accounts);
    } catch (err) {
      setConnState('error');
      setError(err instanceof Error ? err.message : 'Falha ao autenticar na Deriv.');
    }
  };

  const handleSwitchAccount = async (targetLoginId: string) => {
    const nextAcc = accounts.find((a) => a.loginid === targetLoginId);
    const client = clientRef.current;
    if (!nextAcc || !client || nextAcc.loginid === account?.loginid) return;
    if (openContract) {
      setError('Aguarde o fecho do contrato aberto antes de mudar de conta.');
      return;
    }
    setAutoRunning(false);
    setError(null);
    setNotice(null);
    try {
      const connected = await client.connectAccountViaOAuth(nextAcc);
      setAccount(connected);
      setRealAccountAck(false);
      setSessionProfit(0);
      setWins(0);
      setLosses(0);
      setLossStreak(0);
      setClosedHistory([]);
      settledIdsRef.current.clear();
      setNotice(
        `Conta alterada para ${connected.isVirtual ? 'Demo' : 'Real'} ${connected.loginid}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível mudar de conta.');
    }
  };

  const handleStartLiveSimulation = async () => {
    manualDisconnectRef.current = false;
    reconnectAttemptsRef.current = 0;
    simContractRef.current = null;
    setError(null);
    setNotice(null);
    const client = createClient();
    clientRef.current = client;
    setConnState('connecting');

    try {
      await client.connectPublicFeed();
      const simAccount: DerivAccountInfo = {
        loginid: 'SIM-DEMO',
        fullname: 'Simulação · Ticks Reais Deriv',
        email: '',
        currency: 'USD',
        balance: 10000,
        isVirtual: true,
      };
      setAccounts([simAccount]);
      setAccount(simAccount);
      setAuthMethod('sim');
      setSessionRemembered(false);
      setSessionProfit(0);
      setWins(0);
      setLosses(0);
      setLossStreak(0);
      setClosedHistory([]);
      settledIdsRef.current.clear();
      setNotice(
        'Modo Simulação ativo com ticks REAIS da Deriv (sem login). Para operar na sua conta, clique em Ligar Conta Deriv.'
      );
    } catch (err) {
      client.disconnect();
      clientRef.current = null;
      setConnState('error');
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ligar ao feed público da Deriv.'
      );
    }
  };

  const handleDisconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    simContractRef.current = null;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const prevMethod = latestRef.current.authMethod;
    setAutoRunning(false);
    clientRef.current?.disconnect();
    clientRef.current = null;
    if (prevMethod !== 'sim') {
      void logoutDerivOAuth();
    }
    setAuthMethod(null);
    setSessionRemembered(false);
    setAccount(null);
    setAccounts([]);
    setToken('');
    setTicks([]);
    setOpenContract(null);
    setConnState('disconnected');
    setNotice(prevMethod === 'sim' ? null : 'Sessão Deriv terminada.');
  }, []);

  useEffect(() => {
    return () => {
      manualDisconnectRef.current = true;
      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      clientRef.current?.disconnect();
      clientRef.current = null;
    };
  }, []);

  // Single source of truth for live Deriv tick subscription (connect, account switch, asset change)
  useEffect(() => {
    if (connState !== 'connected' || !account?.loginid) return;
    void loadSymbolFeed(config.symbol);
  }, [config.symbol, connState, account?.loginid, loadSymbolFeed]);

  // Real auto-trading loop: evaluates live Deriv ticks immediately & schedules exact cooldown wake-up
  useEffect(() => {
    if (!autoRunning || connState !== 'connected' || !account) return;
    if (openContract || orderInFlightRef.current) return;
    if (signal.action === 'HOLD') return;
    if (signal.confidence < config.minConfidence) return;
    if (!account.isVirtual && !realAccountAck) {
      setAutoRunning(false);
      return;
    }

    const cooldownMs = Math.max(0, config.cooldownSeconds) * 1000;
    const elapsedMs = Date.now() - lastOrderAtMs;
    if (cooldownMs > 0 && elapsedMs < cooldownMs) {
      const waitMs = Math.max(20, cooldownMs - elapsedMs);
      const timer = window.setTimeout(() => {
        setCooldownTick((t) => t + 1);
      }, waitMs);
      return () => window.clearTimeout(timer);
    }

    void executeOrder(signal.action, 'Auto');
  }, [
    autoRunning,
    connState,
    account,
    openContract,
    ticks,
    signal.action,
    signal.confidence,
    config.minConfidence,
    lastOrderAtMs,
    config.cooldownSeconds,
    cooldownTick,
    realAccountAck,
    executeOrder,
  ]);

  const toggleAutoBot = () => {
    if (autoRunning) {
      setAutoRunning(false);
      setNotice('Bot Deriv pausado.');
      return;
    }
    if (!account) return;
    if (!account.isVirtual && !realAccountAck) {
      setError('Confirme a caixa de aviso antes de ativar o bot em conta real.');
      return;
    }
    setError(null);
    setAutoRunning(true);
    setNotice(`Bot automático (${strategyMeta.name}) ativo em ${config.symbol}.`);
  };

  const applyStrategyPreset = () => {
    setConfig((c) => ({
      ...c,
      duration: strategyMeta.idealDuration,
      durationUnit: strategyMeta.idealDurationUnit,
      minConfidence: strategyMeta.recommendedMinConfidence,
    }));
    setNotice(`Ajuste ideal aplicado para ${strategyMeta.name}.`);
  };

  const totalClosed = wins + losses;
  const winRate = totalClosed > 0 ? ((wins / totalClosed) * 100).toFixed(1) : '—';
  const tpProgressPct =
    config.takeProfitSession > 0
      ? Math.min(100, Math.max(0, (sessionProfit / config.takeProfitSession) * 100))
      : 0;
  const slProgressPct =
    config.stopLossSession > 0
      ? Math.min(100, Math.max(0, (-sessionProfit / config.stopLossSession) * 100))
      : 0;

  if (connState !== 'connected' || !account) {
    if (checkingSession) {
      return (
        <div className="max-w-xl mx-auto py-16 text-center space-y-2">
          <div className="text-sm font-semibold text-[#e5ebf3]">
            A verificar sessão automática Deriv...
          </div>
          <p className="text-xs text-[#8b9bb0]">
            Se já entrou anteriormente neste navegador, a ligação será feita sem preencher nada.
          </p>
        </div>
      );
    }

    const callbackUri =
      oauthConfig?.redirectUri || `${window.location.origin}/auth/deriv/callback`;
    const copyCallbackUri = async () => {
      try {
        await navigator.clipboard.writeText(callbackUri);
        setCopiedUri(true);
        window.setTimeout(() => setCopiedUri(false), 2000);
      } catch {
        setCopiedUri(false);
      }
    };

    return (
      <div className="max-w-xl mx-auto space-y-6">
        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold text-[#e5ebf3]">
            Bot Automático Deriv
          </h2>
          <p className="text-sm text-[#8b9bb0] leading-relaxed">
            Ligue uma vez à API oficial da Deriv para operar{' '}
            <strong className="text-[#cbd5e1]">Índices de Volatilidade (24/7)</strong> e{' '}
            <strong className="text-[#cbd5e1]">Forex</strong> com login automático, estratégias
            com filtro de confiança e proteção de banca.
          </p>
        </div>

        {/* Instant 1-click live Deriv ticks mode (zero setup) */}
        <div className="bg-[#11161e] border border-[#243246] rounded-md p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#e5ebf3]">
              Abrir Bot Agora (Ticks Reais Deriv)
            </h3>
            <p className="text-xs text-[#8b9bb0] leading-relaxed">
              Sem login, sem token e sem configuração. Opera em conta de simulação (10.000 USD)
              com os preços reais ao vivo da Deriv.
            </p>
          </div>
          <button
            type="button"
            disabled={connState === 'connecting'}
            onClick={() => void handleStartLiveSimulation()}
            className="h-10 px-4 inline-flex items-center justify-center gap-2 bg-[#22c55e] hover:bg-[#16a34a] disabled:opacity-50 text-[#052e16] text-xs font-bold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{connState === 'connecting' ? 'A ligar...' : 'Testar agora'}</span>
          </button>
        </div>

        {/* Auth method segmented toggle */}
        <div className="space-y-3">
          <div className="text-xs text-[#8b9bb0]">
            Ou ligue a sua conta real/demo Deriv:
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#11161e] border border-[#202a38] rounded-md w-fit">
            <button
              type="button"
              onClick={() => {
                setAuthTab('pat');
                setAuthTabManuallyPicked(true);
                setError(null);
              }}
              className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                authTab === 'pat'
                  ? 'bg-[#1a2433] text-[#e5ebf3]'
                  : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              Token PAT
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('oauth');
                setAuthTabManuallyPicked(true);
                setError(null);
              }}
              className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                authTab === 'oauth'
                  ? 'bg-[#1a2433] text-[#e5ebf3]'
                  : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              OAuth 2.0 (1 clique)
            </button>
          </div>
        </div>

        {authTab === 'oauth' ? (
          <div className="bg-[#11161e] border border-[#202a38] rounded-md p-6 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#e5ebf3]">
                Entrar com conta Deriv (OAuth 2.0)
              </h3>
              <p className="text-xs text-[#8b9bb0] leading-relaxed">
                Autenticação oficial via <span className="font-mono text-[#93c5fd]">auth.deriv.com</span>.
                Requer <span className="font-mono text-[#cbd5e1]">DERIV_CLIENT_ID</span> registado
                no servidor (a Deriv desativou o antigo login sem app registada).
              </p>
            </div>

            {oauthConfig && !oauthConfig.oauthConfigured && (
              <details className="p-3 rounded-md bg-[#0b0f14] border border-[#293546] text-xs text-[#cbd5e1]">
                <summary className="cursor-pointer font-semibold text-[#fcd34d]">
                  Ver passos rápidos para ativar o botão (1 vez)
                </summary>
                <div className="mt-3 space-y-2.5 text-[11px] text-[#8b9bb0] leading-relaxed">
                  <ol className="list-decimal list-inside space-y-1">
                    <li>
                      Crie uma app <strong>OAuth 2.0</strong> em{' '}
                      <span className="font-mono text-[#e5ebf3]">developers.deriv.com</span>.
                    </li>
                    <li>Registe esta Redirect URI exata na app:</li>
                  </ol>
                  <div className="flex items-center gap-2 bg-[#11161e] border border-[#293546] rounded-md px-2.5 py-1.5">
                    <span className="font-mono text-[11px] text-[#e5ebf3] truncate flex-1">
                      {callbackUri}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyCallbackUri()}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#60a5fa] hover:text-white shrink-0 cursor-pointer"
                    >
                      {copiedUri ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUri ? 'Copiado' : 'Copiar URI'}</span>
                    </button>
                  </div>
                  <p>
                    3. Adicione <span className="font-mono text-[#e5ebf3]">DERIV_CLIENT_ID</span> e{' '}
                    <span className="font-mono text-[#e5ebf3]">DERIV_SESSION_SECRET</span> em{' '}
                    <strong>Environment Variables / Secrets</strong> e faça <strong>Redeploy</strong>.
                  </p>
                </div>
              </details>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md bg-[#2c1517] border border-[#66262b] text-xs text-[#fca5a5] leading-relaxed"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={
                oauthBusy ||
                connState === 'connecting' ||
                (oauthConfig !== null && !oauthConfig.oauthConfigured)
              }
              onClick={() => void handleOAuthLogin()}
              className="w-full h-11 inline-flex items-center justify-center gap-2 bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              <span>
                {oauthBusy || connState === 'connecting'
                  ? 'A autenticar na Deriv...'
                  : oauthConfig && !oauthConfig.oauthConfigured
                  ? 'Configure DERIV_CLIENT_ID primeiro'
                  : 'Entrar com Deriv'}
              </span>
            </button>

            <div className="flex items-center justify-between gap-3 pt-1 text-[11px] text-[#73849b]">
              <span>Quer ligar agora com Token PAT?</span>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('pat');
                  setAuthTabManuallyPicked(true);
                  setError(null);
                }}
                className="text-[#60a5fa] hover:text-[#93c5fd] font-semibold cursor-pointer whitespace-nowrap"
              >
                Usar Token PAT →
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleConnectPat(e)}
            className="bg-[#11161e] border border-[#202a38] rounded-md p-6 space-y-4"
          >
            <div>
              <label
                htmlFor="deriv-token"
                className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
              >
                Token API da Deriv (permissões Read + Trade)
              </label>
              <div className="relative">
                <input
                  id="deriv-token"
                  type={showToken ? 'text' : 'password'}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Cole o seu token Deriv aqui"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full h-11 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md pl-3.5 pr-11 text-sm text-[#e5ebf3] placeholder:text-[#64748b] font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}
                  className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-[#73849b] mt-1.5 leading-relaxed">
                Crie em <span className="font-mono text-[#93c5fd]">developers.deriv.com</span> ou{' '}
                <span className="font-mono text-[#93c5fd]">app.deriv.com/account/api-token</span>.
                Recomendamos testar primeiro na conta <strong>Demo (VRTC)</strong>.
              </p>
            </div>

            <div>
              <label
                htmlFor="deriv-appid"
                className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
              >
                App ID Deriv (obrigatório para Token PAT)
              </label>
              <input
                id="deriv-appid"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={appId}
                onChange={(e) => setAppId(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                placeholder="Ex.: o seu App ID da Deriv"
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3.5 text-sm text-[#e5ebf3] font-mono placeholder:text-[#64748b]"
              />
              <p className="text-[11px] text-[#73849b] mt-1.5 leading-relaxed">
                Endpoint oficial: <span className="font-mono text-[#93c5fd]">api.derivws.com</span>{' '}
                (aceita App IDs com letras e números).
              </p>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer text-xs text-[#cbd5e1] pt-1">
              <input
                type="checkbox"
                checked={rememberLogin}
                onChange={(e) => setRememberLogin(e.target.checked)}
                className="mt-0.5 accent-[#3b82f6]"
              />
              <span className="leading-relaxed">
                <strong>Lembrar neste navegador e ligar automaticamente</strong> (por 30 dias, via
                cookie seguro HttpOnly — não precisa preencher novamente).
              </span>
            </label>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-md bg-[#2c1517] border border-[#66262b] text-xs text-[#fca5a5] leading-relaxed"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={connState === 'connecting'}
              className="w-full h-11 inline-flex items-center justify-center gap-2 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              <Plug className="w-4 h-4" />
              <span>{connState === 'connecting' ? 'A ligar à Deriv...' : 'Ligar à Deriv'}</span>
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Account header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-[#11161e] border border-[#202a38] rounded-md p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`text-xs font-semibold ${
              authMethod === 'sim'
                ? 'text-[#60a5fa]'
                : account.isVirtual
                ? 'text-[#22c55e]'
                : 'text-[#ef4444]'
            }`}
          >
            {authMethod === 'sim'
              ? 'SIMULAÇÃO · TICKS REAIS'
              : account.isVirtual
              ? 'CONTA DEMO'
              : 'CONTA REAL'}
          </span>
          <span className="text-[#3a4a60]" aria-hidden="true">·</span>
          {accounts.length > 1 ? (
            <select
              aria-label="Selecionar conta Deriv"
              value={account.loginid}
              onChange={(e) => void handleSwitchAccount(e.target.value)}
              className="bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1 text-xs font-mono text-[#e5ebf3]"
            >
              {accounts.map((a) => (
                <option key={a.loginid} value={a.loginid}>
                  {a.isVirtual ? 'Demo' : 'Real'} · {a.loginid} ({a.currency})
                </option>
              ))}
            </select>
          ) : (
            <span className="font-mono text-sm text-[#e5ebf3] font-semibold">
              {account.loginid}
            </span>
          )}
          <span className="text-[#3a4a60]" aria-hidden="true">·</span>
          <span className="text-xs text-[#8b9bb0]">
            {autoRunning ? 'Bot em execução' : 'Bot em espera'}
            {sessionRemembered ? ' · Login auto ativo' : ''}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetSessionStats}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#161d27] hover:bg-[#1f2937] border border-[#2a384c] text-[#cbd5e1] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Zerar sessão</span>
          </button>

          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold bg-[#161d27] hover:bg-[#2a171a] border border-[#2a384c] hover:border-[#66262b] text-[#e5ebf3] hover:text-[#fca5a5] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {authMethod === 'sim' ? <Plug className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
            <span>{authMethod === 'sim' ? 'Ligar Conta Deriv' : 'Desconectar'}</span>
          </button>
        </div>
      </div>

      {/* Real account confirmation gate */}
      {!account.isVirtual && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 rounded-md bg-[#2c1517] border border-[#66262b] text-xs text-[#fca5a5]">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={realAccountAck}
              onChange={(e) => setRealAccountAck(e.target.checked)}
              className="mt-0.5 accent-[#ef4444]"
            />
            <span className="leading-relaxed">
              Atenção: esta é uma <strong>conta REAL Deriv</strong>. Confirmo que o bot pode abrir
              contratos automáticos com o saldo real respeitando a meta e limite de perda abaixo.
            </span>
          </label>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 p-3 rounded-md bg-[#2c1517] border border-[#66262b] text-xs text-[#fca5a5]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="p-3 rounded-md bg-[#10261b] border border-[#1f5c3a] text-xs text-[#86efac]"
        >
          {notice}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="text-xs text-[#8b9bb0]">Saldo Deriv</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-1.5">
            {account.balance.toFixed(2)} {account.currency}
          </div>
        </div>
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4 space-y-2">
          <div>
            <div className="text-xs text-[#8b9bb0]">Lucro da sessão</div>
            <div
              className={`font-mono tabular-nums text-2xl font-semibold mt-1.5 ${
                sessionProfit > 0
                  ? 'text-[#22c55e]'
                  : sessionProfit < 0
                  ? 'text-[#ef4444]'
                  : 'text-[#e5ebf3]'
              }`}
            >
              {sessionProfit >= 0 ? '+' : ''}
              {sessionProfit.toFixed(2)} {account.currency}
            </div>
          </div>
          {(config.takeProfitSession > 0 || config.stopLossSession > 0) && (
            <div className="h-1.5 bg-[#1b2430] rounded-full overflow-hidden flex">
              {sessionProfit >= 0 ? (
                <div
                  className="bg-[#22c55e] h-full transition-all"
                  style={{ width: `${tpProgressPct}%` }}
                />
              ) : (
                <div
                  className="bg-[#ef4444] h-full transition-all"
                  style={{ width: `${slProgressPct}%` }}
                />
              )}
            </div>
          )}
        </div>
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="text-xs text-[#8b9bb0]">Operações (V / D)</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-1.5">
            {wins} / {losses}
          </div>
          <div className="text-[11px] text-[#73849b] mt-0.5">
            Acerto: {winRate}%
            {config.maxConsecutiveLosses > 0 ? ` · Seq. perda: ${lossStreak}/${config.maxConsecutiveLosses}` : ''}
          </div>
        </div>
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="text-xs text-[#8b9bb0]">Próxima entrada</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-1.5">
            {nextStake.toFixed(2)} {account.currency}
          </div>
          <div className="text-[11px] text-[#73849b] mt-0.5">
            {config.martingaleEnabled && lossStreak > 0
              ? `Martingale passo ${Math.min(lossStreak, config.martingaleMaxSteps)}`
              : 'Stake base'}
          </div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Chart + Live Metrics + Controls + Open Contract */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
                  {symbolSpec.label}
                </h3>
                <p className="text-[11px] text-[#73849b] font-mono">
                  {symbolSpec.symbol} · {symbolSpec.group} · {strategyMeta.name}
                </p>
              </div>
              <div className="text-right">
                <div
                  className={`text-sm font-semibold ${
                    signal.action === 'CALL'
                      ? 'text-[#22c55e]'
                      : signal.action === 'PUT'
                      ? 'text-[#ef4444]'
                      : 'text-[#d97706]'
                  }`}
                >
                  {signal.action === 'CALL'
                    ? 'COMPRA (CALL)'
                    : signal.action === 'PUT'
                    ? 'VENDA (PUT)'
                    : 'AGUARDAR'}
                </div>
                <div className="text-[11px] text-[#8b9bb0]">{signal.reason}</div>
              </div>
            </div>

            <LiveTickChart prices={ticks} decimals={symbolSpec.decimals} />

            {/* Live indicator strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
              <div className="bg-[#0b0f14] border border-[#202a38] rounded-md px-3 py-2">
                <div className="text-[#73849b]">Regime / ER</div>
                <div
                  className={`font-semibold mt-0.5 ${
                    signal.regime === 'Tendência'
                      ? 'text-[#22c55e]'
                      : signal.regime === 'Reversão'
                      ? 'text-[#60a5fa]'
                      : 'text-[#d97706]'
                  }`}
                >
                  {signal.regime === 'Lateral / Ruído' ? 'Ruído' : signal.regime}{' '}
                  <span className="font-mono text-[10px] text-[#8b9bb0]">
                    {(signal.efficiency * 100).toFixed(0)}%
                  </span>
                </div>
              </div>
              <div className="bg-[#0b0f14] border border-[#202a38] rounded-md px-3 py-2">
                <div className="text-[#73849b]">RSI (14)</div>
                <div className="font-mono text-[#e5ebf3] font-semibold mt-0.5">
                  {signal.rsi !== null ? signal.rsi.toFixed(1) : '—'}
                </div>
              </div>
              <div className="bg-[#0b0f14] border border-[#202a38] rounded-md px-3 py-2">
                <div className="text-[#73849b]">Confiança</div>
                <div
                  className={`font-mono font-semibold mt-0.5 ${
                    signal.confidence >= config.minConfidence
                      ? 'text-[#22c55e]'
                      : 'text-[#cbd5e1]'
                  }`}
                >
                  {signal.confidence}% / mín. {config.minConfidence}%
                </div>
              </div>
              <div className="bg-[#0b0f14] border border-[#202a38] rounded-md px-3 py-2">
                <div className="text-[#73849b]">Próx. leitura</div>
                <div className="font-mono text-[#e5ebf3] font-semibold mt-0.5">
                  {cooldownLeftSec > 0
                    ? `${cooldownLeftSec}s`
                    : `${ticks.length}/${signal.requiredTicks} ticks`}
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={toggleAutoBot}
                className={`h-11 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  autoRunning
                    ? 'bg-[#1c2430] hover:bg-[#253041] border border-[#344358] text-[#e5ebf3]'
                    : 'bg-[#3b82f6] hover:bg-[#2563eb] text-white'
                }`}
              >
                {autoRunning ? (
                  <>
                    <Pause className="w-4 h-4" />
                    <span>Parar Bot</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    <span>Iniciar Bot Auto</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={orderBusy || Boolean(openContract)}
                onClick={() => void executeOrder('CALL', 'Manual')}
                className="h-11 inline-flex items-center justify-center gap-1.5 bg-[#10261b] hover:bg-[#163827] border border-[#1f5c3a] text-[#86efac] text-xs font-semibold rounded-md disabled:opacity-50 cursor-pointer"
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>CALL (Compra)</span>
              </button>

              <button
                type="button"
                disabled={orderBusy || Boolean(openContract)}
                onClick={() => void executeOrder('PUT', 'Manual')}
                className="h-11 inline-flex items-center justify-center gap-1.5 bg-[#2c1517] hover:bg-[#3d1c20] border border-[#66262b] text-[#fca5a5] text-xs font-semibold rounded-md disabled:opacity-50 cursor-pointer"
              >
                <ArrowDownRight className="w-4 h-4" />
                <span>PUT (Venda)</span>
              </button>
            </div>
          </div>

          {/* Open Contract */}
          {openContract && (
            <div className="bg-[#11161e] border border-[#324663] rounded-md p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#e5ebf3]">
                  Contrato aberto #{openContract.contractId}
                </span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    openContract.profit >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                  }`}
                >
                  {openContract.profit >= 0 ? '+' : ''}
                  {openContract.profit.toFixed(2)} {account.currency}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] text-[#8b9bb0]">
                <div>
                  Tipo: <span className="text-[#e5ebf3] font-semibold">{openContract.contractType}</span>
                </div>
                <div>
                  Entrada:{' '}
                  <span className="font-mono text-[#e5ebf3]">
                    {openContract.entrySpot !== null
                      ? openContract.entrySpot.toFixed(symbolSpec.decimals)
                      : '—'}
                  </span>
                </div>
                <div>
                  Atual:{' '}
                  <span className="font-mono text-[#e5ebf3]">
                    {openContract.currentSpot !== null
                      ? openContract.currentSpot.toFixed(symbolSpec.decimals)
                      : '—'}
                  </span>
                </div>
                <div>
                  Payout:{' '}
                  <span className="font-mono text-[#e5ebf3]">
                    {openContract.payout.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Strategy & Risk Settings */}
        <div className="lg:col-span-5 bg-[#11161e] border border-[#202a38] rounded-md p-4 space-y-4">
          <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
            Configuração do Bot
          </h3>

          <div className="space-y-3 text-xs">
            {/* 1-tap execution speed selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[#8b9bb0]">
                <span>Velocidade das entradas</span>
                {lastLatencyMs !== null && (
                  <span className="font-mono text-[11px] text-[#22c55e]">
                    Última ordem: {lastLatencyMs} ms
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 bg-[#0b0f14] border border-[#202a38] rounded-md">
                {(
                  [
                    {
                      label: 'Turbo (0s)',
                      cooldown: 0,
                      strategy: 'momentum' as DerivStrategyMode,
                      minConf: 55,
                    },
                    {
                      label: 'Rápido (1s)',
                      cooldown: 1,
                      strategy: 'ema_rsi' as DerivStrategyMode,
                      minConf: 60,
                    },
                    {
                      label: 'Precisão (3s)',
                      cooldown: 3,
                      strategy: 'auto_consenso' as DerivStrategyMode,
                      minConf: 74,
                    },
                  ] as const
                ).map((preset) => {
                  const active =
                    config.cooldownSeconds === preset.cooldown &&
                    config.strategy === preset.strategy;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setConfig((c) => ({
                          ...c,
                          cooldownSeconds: preset.cooldown,
                          strategy: preset.strategy,
                          minConfidence: preset.minConf,
                        }));
                        setNotice(`Modo ${preset.label} ativado.`);
                      }}
                      className={`py-2 px-2 text-[11px] font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#3b82f6] text-white'
                          : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[#8b9bb0] mb-1">Ativo Deriv</label>
              <select
                value={config.symbol}
                disabled={autoRunning || Boolean(openContract)}
                onChange={(e) => setConfig((c) => ({ ...c, symbol: e.target.value }))}
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3] disabled:opacity-60"
              >
                <optgroup label="Índices Sintéticos (24/7)">
                  {DERIV_SYMBOLS.filter((s) => s.group === 'Sintéticos 24/7').map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.label} ({s.symbol})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Forex e Ouro">
                  {DERIV_SYMBOLS.filter((s) => s.group === 'Forex').map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[#8b9bb0]">Estratégia</label>
              <select
                value={config.strategy}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, strategy: e.target.value as DerivStrategyMode }))
                }
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3]"
              >
                {DERIV_STRATEGIES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} · {st.badge}
                  </option>
                ))}
              </select>
              <div className="p-2.5 rounded-md bg-[#0b0f14] border border-[#1d2735] space-y-1.5">
                <p className="text-[11px] text-[#8b9bb0] leading-relaxed">
                  {strategyMeta.description}
                </p>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#73849b]">
                    Ideal: {strategyMeta.idealDuration}
                    {strategyMeta.idealDurationUnit === 't' ? ' ticks' : ' min'} · mín.{' '}
                    {strategyMeta.recommendedMinConfidence}%
                  </span>
                  <button
                    type="button"
                    onClick={applyStrategyPreset}
                    className="text-[#60a5fa] hover:text-[#93c5fd] font-semibold cursor-pointer"
                  >
                    Aplicar ideal
                  </button>
                </div>
              </div>

              {/* Honest live backtest ranking on current asset ticks */}
              <div className="p-2.5 rounded-md bg-[#0b0f14] border border-[#1d2735] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#cbd5e1]">
                    Desempenho real nos últimos ticks
                  </span>
                  {bestRankedStrategy && bestRankedStrategy.id !== config.strategy && (
                    <button
                      type="button"
                      onClick={() => {
                        const meta = getDerivStrategyMeta(bestRankedStrategy.id);
                        setConfig((c) => ({
                          ...c,
                          strategy: meta.id,
                          minConfidence: meta.recommendedMinConfidence,
                        }));
                        setNotice(
                          `Estratégia alterada para ${meta.name} (${bestRankedStrategy.winRatePct}% nos últimos ${bestRankedStrategy.total} sinais).`
                        );
                      }}
                      className="text-[11px] font-semibold text-[#22c55e] hover:text-[#4ade80] cursor-pointer whitespace-nowrap"
                    >
                      Usar melhor
                    </button>
                  )}
                </div>
                {strategyRanking.some((r) => r.winRatePct !== null) ? (
                  <div className="space-y-1">
                    {strategyRanking
                      .filter((r) => r.winRatePct !== null)
                      .slice(0, 3)
                      .map((row, idx) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            const meta = getDerivStrategyMeta(row.id);
                            setConfig((c) => ({
                              ...c,
                              strategy: meta.id,
                              minConfidence: meta.recommendedMinConfidence,
                            }));
                          }}
                          className={`w-full flex items-center justify-between px-2 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                            row.id === config.strategy
                              ? 'bg-[#172233] text-[#e5ebf3] border border-[#2d415c]'
                              : 'hover:bg-[#131b26] text-[#9fb0c5]'
                          }`}
                        >
                          <span className="truncate">
                            {idx + 1}. {row.name}
                          </span>
                          <span className="font-mono whitespace-nowrap ml-2">
                            <span
                              className={
                                (row.winRatePct ?? 0) >= 60
                                  ? 'text-[#22c55e] font-semibold'
                                  : (row.winRatePct ?? 0) >= 50
                                  ? 'text-[#e5ebf3]'
                                  : 'text-[#ef4444]'
                              }
                            >
                              {row.winRatePct?.toFixed(0)}%
                            </span>{' '}
                            <span className="text-[#73849b]">
                              ({row.wins}W/{row.losses}L)
                            </span>
                          </span>
                        </button>
                      ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#73849b]">
                    A recolher ticks suficientes para medir o acerto real deste ativo (mín. 40 ticks)...
                  </p>
                )}
                <p className="text-[10px] text-[#64748b] leading-snug">
                  Medição real em entradas não sobrepostas neste ativo; nenhum bot garante 98% nem lucro futuro.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#8b9bb0] mb-1">
                  Stake ({account.currency})
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0.35}
                  value={config.stake}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, stake: Math.max(0.35, Number(e.target.value) || 0.35) }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3] font-mono"
                />
              </div>

              <div>
                <label className="block text-[#8b9bb0] mb-1">Duração</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={config.durationUnit === 't' ? 10 : 60}
                    value={config.duration}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        duration: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-16 h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-2 text-sm text-[#e5ebf3] font-mono"
                  />
                  <select
                    value={config.durationUnit}
                    onChange={(e) => {
                      const unit = e.target.value as DerivDurationUnit;
                      setConfig((c) => ({
                        ...c,
                        durationUnit: unit,
                        duration: unit === 't' ? Math.max(1, Math.min(10, c.duration)) : Math.max(1, c.duration),
                      }));
                    }}
                    className="flex-1 h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-2 text-xs text-[#e5ebf3]"
                  >
                    <option value="t">Ticks</option>
                    <option value="m">Min</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#8b9bb0] mb-1">Meta lucro sessão</label>
                <input
                  type="number"
                  step="1"
                  min={0}
                  value={config.takeProfitSession}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, takeProfitSession: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3] font-mono"
                />
              </div>

              <div>
                <label className="block text-[#8b9bb0] mb-1">Stop loss sessão</label>
                <input
                  type="number"
                  step="1"
                  min={0}
                  value={config.stopLossSession}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, stopLossSession: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3] font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[#8b9bb0] mb-1">Intervalo (s)</label>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={config.cooldownSeconds}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      cooldownSeconds: Math.max(
                        0,
                        Math.min(300, Number.isFinite(Number(e.target.value)) ? Math.floor(Number(e.target.value)) : 0)
                      ),
                    }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 text-sm text-[#e5ebf3] font-mono"
                />
              </div>

              <div>
                <label className="block text-[#8b9bb0] mb-1">Conf. mín.</label>
                <select
                  value={config.minConfidence}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, minConfidence: Number(e.target.value) || 65 }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-2 text-xs font-mono text-[#e5ebf3]"
                >
                  <option value={55}>55%</option>
                  <option value={60}>60%</option>
                  <option value={65}>65%</option>
                  <option value={70}>70%</option>
                  <option value={75}>75%</option>
                  <option value={85}>85%</option>
                </select>
              </div>

              <div>
                <label className="block text-[#8b9bb0] mb-1">Máx. perdas</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={config.maxConsecutiveLosses}
                  onChange={(e) =>
                    setConfig((c) => ({
                      ...c,
                      maxConsecutiveLosses: Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0))),
                    }))
                  }
                  title="Pausa o bot após X perdas seguidas (0 = desativado)"
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 text-sm text-[#e5ebf3] font-mono"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#1a222d] space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={config.martingaleEnabled}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, martingaleEnabled: e.target.checked }))
                  }
                  className="accent-[#3b82f6]"
                />
                <span>Ativar Martingale controlado após perda</span>
              </label>

              {config.martingaleEnabled && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[#8b9bb0] mb-1">Multiplicador</label>
                      <input
                        type="number"
                        step="0.1"
                        min={1.1}
                        max={3}
                        value={config.martingaleMultiplier}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            martingaleMultiplier: Math.max(1.1, Math.min(3, Number(e.target.value) || 2)),
                          }))
                        }
                        className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-xs text-[#e5ebf3] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[#8b9bb0] mb-1">Máx. passos</label>
                      <input
                        type="number"
                        min={1}
                        max={4}
                        value={config.martingaleMaxSteps}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            martingaleMaxSteps: Math.max(1, Math.min(4, Math.floor(Number(e.target.value) || 2))),
                          }))
                        }
                        className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-xs text-[#e5ebf3] font-mono"
                      />
                    </div>
                  </div>
                  <div className="p-2 rounded-md bg-[#0b0f14] border border-[#1d2735] text-[11px] text-[#8b9bb0] font-mono">
                    Sequência: {martingalePlan.steps.map((s) => s.toFixed(2)).join(' → ')} · Total máx.:{' '}
                    <span className="text-[#e5ebf3] font-semibold">
                      {martingalePlan.totalExposure.toFixed(2)} {account.currency}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Closed contracts history */}
      <div className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[#202a38] flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
            Contratos Executados na Deriv ({closedHistory.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#202a38] text-[11px] uppercase tracking-wider text-[#73849b] bg-[#0e131a]">
                <th className="py-2.5 px-4 font-medium">Hora</th>
                <th className="py-2.5 px-4 font-medium">Contrato</th>
                <th className="py-2.5 px-4 font-medium">Ativo</th>
                <th className="py-2.5 px-4 font-medium">Direção</th>
                <th className="py-2.5 px-4 font-medium text-right">Stake</th>
                <th className="py-2.5 px-4 font-medium text-right">Lucro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a222d]">
              {closedHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#73849b]">
                    Nenhum contrato concluído nesta sessão ainda.
                  </td>
                </tr>
              ) : (
                closedHistory.map((row) => (
                  <tr key={row.contractId} className="hover:bg-[#141b24]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#8b9bb0]">
                      {formatTime(row.closedAt)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#cbd5e1]">
                      #{row.contractId}
                    </td>
                    <td className="py-2.5 px-4 text-[#e5ebf3]">{row.symbol}</td>
                    <td
                      className={`py-2.5 px-4 font-semibold ${
                        row.contractType === 'CALL' ? 'text-[#22c55e]' : 'text-[#ef4444]'
                      }`}
                    >
                      {row.contractType}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#cbd5e1]">
                      {row.stake.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${
                        row.profit >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                      }`}
                    >
                      {row.profit >= 0 ? '+' : ''}
                      {row.profit.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
