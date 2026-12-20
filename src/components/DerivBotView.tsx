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
  ShieldAlert,
} from 'lucide-react';
import {
  computeNextDerivStake,
  DEFAULT_DERIV_CONFIG,
  DERIV_SYMBOLS,
  DerivBotConfig,
  DerivContractType,
  DerivDurationUnit,
  DerivStrategyMode,
  evaluateDerivSignal,
  getDerivSymbolSpec,
} from '../engine/deriv';
import { calcEMA } from '../engine/indicators';
import {
  DerivAccountInfo,
  DerivOAuthConfig,
  DerivOpenContract,
  DerivWsClient,
  fetchDerivOAuthConfig,
  fetchDerivOAuthStatus,
  fetchDerivOAuthUrl,
  logoutDerivOAuth,
} from '../services/derivClient';

interface DerivClosedEntry {
  contractId: number;
  symbol: string;
  contractType: string;
  stake: number;
  profit: number;
  closedAt: number;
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
  // Auth mode: OAuth 2.0 PKCE (server-side token exchange) or manual PAT (memory only)
  const [authTab, setAuthTab] = useState<'oauth' | 'pat'>('oauth');
  const [authMethod, setAuthMethod] = useState<'oauth' | 'pat' | null>(null);
  const [oauthConfig, setOauthConfig] = useState<DerivOAuthConfig | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Token kept strictly in React memory — never persisted to localStorage or Firestore
  const [token, setToken] = useState('');
  const [appId, setAppId] = useState('');
  const [showToken, setShowToken] = useState(false);

  const [connState, setConnState] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [accounts, setAccounts] = useState<DerivAccountInfo[]>([]);
  const [account, setAccount] = useState<DerivAccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<DerivBotConfig>(() => ({ ...DEFAULT_DERIV_CONFIG }));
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

  const clientRef = useRef<DerivWsClient | null>(null);
  const popupRef = useRef<Window | null>(null);
  const popupTimerRef = useRef<number | null>(null);
  const settledIdsRef = useRef<Set<number>>(new Set());
  const orderInFlightRef = useRef(false);

  const latestRef = useRef({
    account,
    config,
    autoRunning,
    openContract,
    lossStreak,
    sessionProfit,
    lastOrderAtMs,
  });
  latestRef.current = {
    account,
    config,
    autoRunning,
    openContract,
    lossStreak,
    sessionProfit,
    lastOrderAtMs,
  };

  const symbolSpec = useMemo(() => getDerivSymbolSpec(config.symbol), [config.symbol]);
  const signal = useMemo(
    () => evaluateDerivSignal(ticks, config.strategy),
    [ticks, config.strategy]
  );
  const nextStake = useMemo(
    () => computeNextDerivStake(config.stake, lossStreak, config),
    [config, lossStreak]
  );

  const loadSymbolFeed = useCallback(async (symbol: string) => {
    const client = clientRef.current;
    if (!client?.isOpen()) return;
    setTicks([]);
    try {
      const history = await client.fetchTickHistory(symbol, 80);
      setTicks(history);
      await client.subscribeTicks(symbol);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar ticks da Deriv.');
    }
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
        setError(`Saldo insuficiente (${acc.balance.toFixed(2)} ${acc.currency}) para entrada de ${stake.toFixed(2)}.`);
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
          `${sourceLabel}: ${side === 'CALL' ? 'COMPRA (CALL)' : 'VENDA (PUT)'} ${res.buyPrice.toFixed(2)} ${acc.currency} em ${cfg.symbol} (#${res.contractId}).`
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

    if (isWin) {
      setWins((w) => w + 1);
      setLossStreak(0);
    } else {
      setLosses((l) => l + 1);
      setLossStreak((s) => s + 1);
    }

    const updatedProfit = Number((latestRef.current.sessionProfit + profit).toFixed(2));
    setSessionProfit(updatedProfit);

    const { takeProfitSession, stopLossSession } = latestRef.current.config;
    if (takeProfitSession > 0 && updatedProfit >= takeProfitSession) {
      setAutoRunning(false);
      setNotice(`Meta de lucro atingida (+${updatedProfit.toFixed(2)}). Bot pausado automaticamente.`);
    } else if (stopLossSession > 0 && updatedProfit <= -stopLossSession) {
      setAutoRunning(false);
      setError(`Limite de perda atingido (${updatedProfit.toFixed(2)}). Bot pausado automaticamente.`);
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
            setConnState('disconnected');
            setAutoRunning(false);
          } else if (st === 'connecting') {
            setConnState('connecting');
          } else if (st === 'connected') {
            setConnState('connected');
          }
        },
        onBalance: (balance, currency) => {
          setAccount((prev) => (prev ? { ...prev, balance, currency } : prev));
        },
        onTick: (sym, quote) => {
          if (sym !== latestRef.current.config.symbol) return;
          setTicks((prev) => {
            const next = [...prev, quote];
            return next.length > 120 ? next.slice(next.length - 120) : next;
          });
        },
        onContractUpdate: handleContractUpdate,
      }),
    [handleContractUpdate]
  );

  const completeOAuthSession = useCallback(async () => {
    const client = createClient();
    clientRef.current = client;
    setConnState('connecting');
    setError(null);
    setNotice(null);

    try {
      const list = await client.listAccountsViaOAuth();
      setAccounts(list);
      const initialAcc = list.find((a) => a.isVirtual) ?? list[0];
      const connected = await client.connectAccountViaOAuth(initialAcc);
      setAccount(connected);
      setAuthMethod('oauth');
      setRealAccountAck(false);
      setSessionProfit(0);
      setWins(0);
      setLosses(0);
      setLossStreak(0);
      setClosedHistory([]);
      settledIdsRef.current.clear();
      setNotice(
        `Ligado via OAuth Deriv à conta ${connected.isVirtual ? 'Demo' : 'Real'} ${connected.loginid}.`
      );
      await loadSymbolFeed(latestRef.current.config.symbol);
    } catch (err) {
      client.disconnect();
      clientRef.current = null;
      setAccount(null);
      setAccounts([]);
      setAuthMethod(null);
      setConnState('error');
      setError(err instanceof Error ? err.message : 'Falha ao carregar conta OAuth da Deriv.');
    } finally {
      setOauthBusy(false);
    }
  }, [createClient, loadSymbolFeed]);

  // Check OAuth configuration & existing cookie session on mount
  useEffect(() => {
    let active = true;
    void fetchDerivOAuthConfig()
      .then((cfg) => {
        if (active) setOauthConfig(cfg);
      })
      .catch(() => {
        if (active) setOauthConfig(null);
      });

    void fetchDerivOAuthStatus().then((connected) => {
      if (active && connected) {
        void completeOAuthSession();
      }
    });

    return () => {
      active = false;
    };
  }, [completeOAuthSession]);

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
        void completeOAuthSession();
      } else if (data.type === 'DERIV_OAUTH_ERROR') {
        setOauthBusy(false);
        setConnState('error');
        setError(data.error || 'Autenticação OAuth Deriv recusada.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [completeOAuthSession]);

  const handleOAuthLogin = async () => {
    setError(null);
    setNotice(null);
    setOauthBusy(true);

    // Open blank popup immediately inside the click gesture to avoid popup blockers
    const popup = window.open(
      'about:blank',
      'deriv_oauth_popup',
      'width=560,height=720,menubar=no,toolbar=no,status=no'
    );
    if (!popup) {
      setOauthBusy(false);
      setError('O navegador bloqueou a janela popup. Permita popups para este site e tente novamente.');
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

    try {
      const authUrl = await fetchDerivOAuthUrl();
      popup.location.href = authUrl;
    } catch (err) {
      popup.close();
      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
        popupTimerRef.current = null;
      }
      popupRef.current = null;
      setOauthBusy(false);
      setError(err instanceof Error ? err.message : 'Não foi possível iniciar OAuth Deriv.');
    }
  };

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!token.trim()) {
      setError('Cole o seu Token API (PAT) da Deriv para ligar.');
      return;
    }

    const client = createClient();
    clientRef.current = client;
    setConnState('connecting');

    try {
      const list = await client.listAccounts(token, appId);
      setAccounts(list);
      // Prefer Demo account safely on initial connection
      const initialAcc = list.find((a) => a.isVirtual) ?? list[0];
      const connected = await client.connectAccount(token, initialAcc, appId);
      setAccount(connected);
      setAuthMethod('pat');
      setRealAccountAck(false);
      setSessionProfit(0);
      setWins(0);
      setLosses(0);
      setLossStreak(0);
      setClosedHistory([]);
      settledIdsRef.current.clear();
      setNotice(
        `Ligado à conta ${connected.isVirtual ? 'Demo' : 'Real'} ${connected.loginid} via api.derivws.com.`
      );
      await loadSymbolFeed(config.symbol);
    } catch (err) {
      client.disconnect();
      clientRef.current = null;
      setAccount(null);
      setAccounts([]);
      setAuthMethod(null);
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
      const connected =
        authMethod === 'oauth'
          ? await client.connectAccountViaOAuth(nextAcc)
          : await client.connectAccount(token, nextAcc, appId);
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
      await loadSymbolFeed(config.symbol);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível mudar de conta.');
    }
  };

  const handleDisconnect = useCallback(() => {
    setAutoRunning(false);
    clientRef.current?.disconnect();
    clientRef.current = null;
    if (authMethod === 'oauth') {
      void logoutDerivOAuth();
    }
    setAuthMethod(null);
    setAccount(null);
    setAccounts([]);
    setToken('');
    setTicks([]);
    setOpenContract(null);
    setConnState('disconnected');
    setNotice(null);
  }, [authMethod]);

  useEffect(() => {
    return () => {
      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
      }
      clientRef.current?.disconnect();
      clientRef.current = null;
    };
  }, []);

  // Reload live Deriv tick stream when user changes asset while connected
  useEffect(() => {
    if (connState !== 'connected') return;
    void loadSymbolFeed(config.symbol);
  }, [config.symbol, connState, loadSymbolFeed]);

  // Real auto-trading loop: evaluates live Deriv ticks & places real CALL/PUT contracts
  useEffect(() => {
    if (!autoRunning || connState !== 'connected' || !account) return;
    if (openContract || orderInFlightRef.current) return;
    if (signal.action === 'HOLD') return;
    if (!account.isVirtual && !realAccountAck) {
      setAutoRunning(false);
      return;
    }

    const elapsedMs = Date.now() - lastOrderAtMs;
    const cooldownMs = Math.max(2, config.cooldownSeconds) * 1000;
    if (elapsedMs < cooldownMs) return;

    void executeOrder(signal.action, 'Auto');
  }, [
    autoRunning,
    connState,
    account,
    openContract,
    signal.action,
    lastOrderAtMs,
    config.cooldownSeconds,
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
    setNotice(`Bot automático ativo em ${config.symbol}.`);
  };

  const totalClosed = wins + losses;
  const winRate = totalClosed > 0 ? ((wins / totalClosed) * 100).toFixed(1) : '—';

  if (connState !== 'connected' || !account) {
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
            Ligue diretamente à API oficial WebSocket da Deriv para operar{' '}
            <strong className="text-[#cbd5e1]">Índices de Volatilidade (24/7)</strong> e{' '}
            <strong className="text-[#cbd5e1]">Forex</strong> com sinais em tempo real, meta de
            lucro e limite de perda.
          </p>
        </div>

        {/* Auth method segmented toggle */}
        <div className="flex items-center gap-1 p-1 bg-[#11161e] border border-[#202a38] rounded-md w-fit">
          <button
            type="button"
            onClick={() => {
              setAuthTab('oauth');
              setError(null);
            }}
            className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
              authTab === 'oauth'
                ? 'bg-[#1a2433] text-[#e5ebf3]'
                : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
            }`}
          >
            OAuth 2.0 (Deriv)
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthTab('pat');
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
        </div>

        {authTab === 'oauth' ? (
          <div className="bg-[#11161e] border border-[#202a38] rounded-md p-6 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#e5ebf3]">
                Entrar com conta Deriv (OAuth 2.0 + PKCE)
              </h3>
              <p className="text-xs text-[#8b9bb0] leading-relaxed">
                Autenticação oficial segura via popup (<span className="font-mono text-[#93c5fd]">auth.deriv.com</span>) com
                escopo <span className="font-mono text-[#cbd5e1]">trade account_manage</span>. O token nunca fica exposto no navegador.
              </p>
            </div>

            {oauthConfig && !oauthConfig.oauthConfigured && (
              <div className="p-3.5 rounded-md bg-[#261c0b] border border-[#78350f] text-xs text-[#fcd34d] space-y-2 leading-relaxed">
                <p>
                  Configure <span className="font-mono font-semibold">DERIV_CLIENT_ID</span> (e
                  opcionalmente <span className="font-mono font-semibold">DERIV_CLIENT_SECRET</span>)
                  em <strong>Secrets</strong> ou <strong>Vercel → Environment Variables</strong>.
                </p>
                <div className="flex items-center gap-2 bg-[#0b0f14] border border-[#3a2f15] rounded-md px-2.5 py-1.5">
                  <span className="font-mono text-[11px] text-[#e5ebf3] truncate flex-1">
                    {callbackUri}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCallbackUri()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#fcd34d] hover:text-white shrink-0 cursor-pointer"
                  >
                    {copiedUri ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUri ? 'Copiado' : 'Copiar URI'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-[#fde68a]/80">
                  Registe esta Redirect URI no painel de desenvolvedor da Deriv.
                </p>
              </div>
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
              disabled={oauthBusy || connState === 'connecting'}
              onClick={() => void handleOAuthLogin()}
              className="w-full h-11 inline-flex items-center justify-center gap-2 bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              <span>
                {oauthBusy || connState === 'connecting'
                  ? 'A autenticar na Deriv...'
                  : 'Entrar com Deriv'}
              </span>
            </button>

            <p className="text-[11px] text-[#73849b] leading-relaxed">
              Prefere usar token manual? Alterne para o separador <strong>Token PAT</strong> acima.
            </p>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleConnect(e)}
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
                Crie em <span className="font-mono text-[#93c5fd]">app.deriv.com/account/api-token</span>.
                O token fica apenas na memória desta sessão e é apagado ao sair. Recomendamos testar primeiro na conta <strong>Demo (VRTC)</strong>.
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
                inputMode="numeric"
                value={appId}
                onChange={(e) => setAppId(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Ex.: o seu App ID da Deriv"
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3.5 text-sm text-[#e5ebf3] font-mono placeholder:text-[#64748b]"
              />
              <p className="text-[11px] text-[#73849b] mt-1.5 leading-relaxed">
                Novo endpoint oficial: <span className="font-mono text-[#93c5fd]">api.derivws.com</span> (o antigo <span className="font-mono">ws.derivws.com</span> foi desativado).
              </p>
            </div>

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
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`text-xs font-semibold ${
              account.isVirtual ? 'text-[#22c55e]' : 'text-[#ef4444]'
            }`}
          >
            {account.isVirtual ? 'CONTA DEMO' : 'CONTA REAL'}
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
            {autoRunning ? 'Bot automático em execução' : 'Bot em espera'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleDisconnect}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold bg-[#161d27] hover:bg-[#2a171a] border border-[#2a384c] hover:border-[#66262b] text-[#e5ebf3] hover:text-[#fca5a5] rounded-md transition-colors cursor-pointer whitespace-nowrap"
        >
          <Power className="w-3.5 h-3.5" />
          <span>Desconectar</span>
        </button>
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
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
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
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="text-xs text-[#8b9bb0]">Operações (V / D)</div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-1.5">
            {wins} / {losses}
          </div>
          <div className="text-[11px] text-[#73849b] mt-0.5">Acerto: {winRate}%</div>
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
        {/* Left: Chart + Controls + Open Contract */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
                  {symbolSpec.label}
                </h3>
                <p className="text-[11px] text-[#73849b] font-mono">
                  {symbolSpec.symbol} · {symbolSpec.group}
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

            <div>
              <label className="block text-[#8b9bb0] mb-1">Estratégia de entrada</label>
              <select
                value={config.strategy}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, strategy: e.target.value as DerivStrategyMode }))
                }
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3]"
              >
                <option value="ema_rsi">Consenso EMA + RSI</option>
                <option value="momentum">Momentum Rápido (3 ticks)</option>
                <option value="rsi_reversal">Reversão RSI (30 / 70)</option>
              </select>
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
                    min={config.durationUnit === 't' ? 5 : 1}
                    max={config.durationUnit === 't' ? 10 : 60}
                    value={config.duration}
                    onChange={(e) =>
                      setConfig((c) => ({
                        ...c,
                        duration: Math.max(1, Math.floor(Number(e.target.value) || 5)),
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
                        duration: unit === 't' ? Math.max(5, Math.min(10, c.duration)) : Math.max(1, c.duration),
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

            <div>
              <label className="block text-[#8b9bb0] mb-1">
                Intervalo mínimo entre ordens (seg)
              </label>
              <input
                type="number"
                min={2}
                max={300}
                value={config.cooldownSeconds}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, cooldownSeconds: Math.max(2, Math.floor(Number(e.target.value) || 4)) }))
                }
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] rounded-md px-3 text-sm text-[#e5ebf3] font-mono"
              />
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
