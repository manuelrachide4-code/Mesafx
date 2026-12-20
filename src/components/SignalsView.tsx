import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  Camera,
  Check,
  Copy,
  Minus,
  Play,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { getPairSpec } from '../engine/constants';
import {
  buildPairSignalReport,
  formatSignalShareText,
  PairSignalReport,
  SignalUserConfig,
} from '../engine/signals';
import { formatDateTime, formatPrice } from '../engine/format';
import { calculateLotSize } from '../engine/risk';
import {
  AccountState,
  Candle,
  LiveFeedState,
  OrderSide,
  PairSymbol,
  RiskConfig,
  SignalMode,
} from '../types/forex';

interface SignalsViewProps {
  activePairs: PairSymbol[];
  signalUserConfig: SignalUserConfig;
  candlesByPair: Record<PairSymbol, Candle[]>;
  liveQuotes: Partial<Record<PairSymbol, number>>;
  liveFeed: LiveFeedState;
  signalMode: SignalMode;
  onChangeSignalMode: (mode: SignalMode) => void;
  account: AccountState;
  risk: RiskConfig;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onRefreshFeed: () => void;
  onOpenAiAnalyzer: () => void;
  onOpenCustomize: () => void;
  onSelectPairForChart: (pair: PairSymbol) => void;
  onExecuteSignal: (params: {
    pair: PairSymbol;
    side: OrderSide;
    lots: number;
    stopLossPips: number;
    takeProfitPips: number;
    reason: string;
  }) => void;
}

export function SignalsView({
  activePairs,
  signalUserConfig,
  candlesByPair,
  liveQuotes,
  liveFeed,
  signalMode,
  onChangeSignalMode,
  account,
  risk,
  soundEnabled,
  onToggleSound,
  onRefreshFeed,
  onOpenAiAnalyzer,
  onOpenCustomize,
  onSelectPairForChart,
  onExecuteSignal,
}: SignalsViewProps) {
  const [filter, setFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'WAIT'>('ALL');
  const [selectedPair, setSelectedPair] = useState<PairSymbol>(activePairs[0] ?? 'EUR/USD');
  const [copiedPair, setCopiedPair] = useState<PairSymbol | null>(null);
  const [executedMsg, setExecutedMsg] = useState<string | null>(null);

  const hasLiveData = liveFeed.source === 'fastforex' && Object.keys(liveQuotes).length > 0;

  const reports = useMemo<PairSignalReport[]>(() => {
    if (!hasLiveData) return [];
    return activePairs
      .filter((pair) => (candlesByPair[pair]?.length ?? 0) > 0)
      .map((pair) =>
        buildPairSignalReport(
          pair,
          candlesByPair[pair],
          liveQuotes[pair],
          signalMode,
          signalUserConfig
        )
      );
  }, [activePairs, candlesByPair, liveQuotes, hasLiveData, signalMode, signalUserConfig]);

  const counts = useMemo(
    () => ({
      buy: reports.filter((r) => r.action === 'BUY').length,
      sell: reports.filter((r) => r.action === 'SELL').length,
      wait: reports.filter((r) => r.action === 'WAIT').length,
    }),
    [reports]
  );

  const filteredReports = useMemo(() => {
    if (filter === 'ALL') return reports;
    return reports.filter((r) => r.action === filter);
  }, [reports, filter]);

  const activeReport =
    reports.find((r) => r.pair === selectedPair) ?? reports[0] ?? null;

  const handleCopy = async (report: PairSignalReport) => {
    try {
      await navigator.clipboard.writeText(formatSignalShareText(report, 'FastForex'));
      setCopiedPair(report.pair);
      setTimeout(() => setCopiedPair(null), 2000);
    } catch {
      setCopiedPair(null);
    }
  };

  const handleExecute = (report: PairSignalReport) => {
    if (report.action === 'WAIT') return;
    const sizing = calculateLotSize({
      pair: report.pair,
      price: report.entryPrice,
      balanceUsd: account.balance,
      riskPct: risk.riskPerTradePct,
      stopLossPips: report.stopLossPips,
    });
    onExecuteSignal({
      pair: report.pair,
      side: report.action,
      lots: sizing.lots,
      stopLossPips: report.stopLossPips,
      takeProfitPips: report.tp1Pips,
      reason: `${report.label} ${report.buyVotes}C/${report.sellVotes}V`,
    });
    setExecutedMsg(
      `${report.label} ${report.pair} · ${sizing.lots.toFixed(2)} lotes`
    );
    setTimeout(() => setExecutedMsg(null), 3500);
  };

  return (
    <div className="space-y-5">
      {/* Live Status Bar */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-medium text-[#e5ebf3] whitespace-nowrap">
            FastForex:{' '}
            <span
              className={
                liveFeed.source === 'fastforex'
                  ? 'text-[#22c55e]'
                  : liveFeed.source === 'loading'
                  ? 'text-[#8b9bb0]'
                  : 'text-[#ef4444]'
              }
            >
              {liveFeed.source === 'fastforex'
                ? 'Conectado'
                : liveFeed.source === 'loading'
                ? 'A ligar...'
                : 'Desconectado'}
            </span>
          </span>
          {liveFeed.updatedAt && liveFeed.source === 'fastforex' && (
            <span className="font-mono tabular-nums text-[#8b9bb0] whitespace-nowrap">
              · {formatDateTime(liveFeed.updatedAt)} UTC
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[#0b0f14] border border-[#202a38] rounded-md p-0.5">
            {(
              [
                { id: 'balanced', label: 'Equilibrado' },
                { id: 'trend', label: 'Tendência' },
                { id: 'scalper', label: 'Scalper' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeSignalMode(m.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  signalMode === m.id
                    ? 'bg-[#1e2938] text-[#e5ebf3]'
                    : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenCustomize}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:border-[#3b82f6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-[#8b9bb0]" />
            <span>Moedas ({activePairs.length})</span>
          </button>

          <button
            type="button"
            onClick={onOpenAiAnalyzer}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#17253a] border border-[#334866] rounded-md hover:bg-[#1d304b] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-[#60a5fa]" />
            <span>Analisar foto</span>
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            aria-pressed={soundEnabled}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              soundEnabled
                ? 'bg-[#17253a] border-[#334866] text-[#93c5fd]'
                : 'bg-[#161d27] border-[#293546] text-[#8b9bb0] hover:text-[#e5ebf3]'
            }`}
          >
            {soundEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            <span>Som</span>
          </button>

          <button
            type="button"
            onClick={onRefreshFeed}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar</span>
          </button>
        </div>
      </section>

      {executedMsg && (
        <div
          role="status"
          className="px-4 py-2.5 bg-[#11241a] border border-[#166534] rounded-md text-xs text-[#4ade80]"
        >
          Ordem registada: {executedMsg}
        </div>
      )}

      {/* Disconnected / Missing API Key State */}
      {!hasLiveData ? (
        <section className="bg-[#11161e] border border-[#202a38] rounded-md p-8 text-center space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#e5ebf3]">
            {liveFeed.source === 'loading'
              ? 'A carregar dados da FastForex...'
              : liveFeed.source === 'error'
              ? 'Falha ao ligar à FastForex'
              : 'Configure FASTFOREX_API_KEY'}
          </h2>
          {liveFeed.source === 'unconfigured' && (
            <p className="text-sm text-[#8b9bb0] max-w-md mx-auto leading-relaxed">
              Adicione <span className="font-mono text-[#e5ebf3]">FASTFOREX_API_KEY</span> em{' '}
              <span className="text-[#e5ebf3] font-medium">Secrets</span> (ou{' '}
              <span className="text-[#e5ebf3] font-medium">Vercel → Settings → Environment Variables</span>{' '}
              seguido de Redeploy) e clique em{' '}
              <span className="text-[#e5ebf3] font-medium">Atualizar</span>.
            </p>
          )}
          {liveFeed.source === 'error' && (
            <p className="text-sm text-[#fca5a5] max-w-md mx-auto leading-relaxed">
              {liveFeed.message || 'Erro de comunicação com o servidor de cotações.'}
            </p>
          )}
          <div className="pt-2">
            <button
              type="button"
              onClick={onRefreshFeed}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tentar ligação</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Summary + Filters */}
          <section className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-6 text-sm">
              <div>
                <span className="text-[#8b9bb0]">Compra </span>
                <span className="font-mono font-semibold tabular-nums text-[#22c55e]">
                  {counts.buy}
                </span>
              </div>
              <div>
                <span className="text-[#8b9bb0]">Venda </span>
                <span className="font-mono font-semibold tabular-nums text-[#ef4444]">
                  {counts.sell}
                </span>
              </div>
              <div>
                <span className="text-[#8b9bb0]">Aguardar </span>
                <span className="font-mono font-semibold tabular-nums text-[#c8d3e1]">
                  {counts.wait}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-[#11161e] border border-[#202a38] rounded-md p-1">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'BUY', label: 'Compra' },
                  { id: 'SELL', label: 'Venda' },
                  { id: 'WAIT', label: 'Aguardar' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    filter === item.id
                      ? 'bg-[#1e2938] text-[#e5ebf3]'
                      : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          {/* Signals Grid + Analysis */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredReports.length === 0 ? (
                <div className="md:col-span-2 bg-[#11161e] border border-[#202a38] rounded-md p-8 text-center text-sm text-[#8b9bb0]">
                  Sem sinais neste filtro.
                </div>
              ) : (
                filteredReports.map((rep) => {
                  const isSelected = rep.pair === activeReport?.pair;
                  const isBuy = rep.action === 'BUY';
                  const isSell = rep.action === 'SELL';
                  const spec = getPairSpec(rep.pair);
                  return (
                    <article
                      key={rep.pair}
                      className={`bg-[#11161e] border rounded-md p-4 transition-colors flex flex-col gap-3 ${
                        isSelected
                          ? 'border-[#3b82f6]'
                          : 'border-[#202a38] hover:border-[#2e3d52]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedPair(rep.pair)}
                        className="w-full text-left flex items-start justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <div className="font-mono text-base font-semibold text-[#e5ebf3]">
                            {rep.pair}
                          </div>
                          <div className="text-[11px] text-[#8b9bb0] mt-0.5">
                            {spec.label}
                          </div>
                        </div>

                        <div className="text-right">
                          <div
                            className={`inline-flex items-center gap-1 font-display text-sm font-bold ${
                              isBuy
                                ? 'text-[#22c55e]'
                                : isSell
                                ? 'text-[#ef4444]'
                                : 'text-[#8b9bb0]'
                            }`}
                          >
                            {isBuy && <ArrowUpRight className="w-4 h-4" />}
                            {isSell && <ArrowDownRight className="w-4 h-4" />}
                            {!isBuy && !isSell && <Minus className="w-3.5 h-3.5" />}
                            <span>{rep.label}</span>
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#8b9bb0]">
                            {rep.buyVotes}C · {rep.sellVotes}V · {rep.waitVotes}N
                          </div>
                        </div>
                      </button>

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1a222d] text-[11px] font-mono tabular-nums">
                        <div>
                          <div className="text-[#73849b] font-sans">Entrada</div>
                          <div className="text-[#e5ebf3] mt-0.5">
                            {formatPrice(rep.pair, rep.entryPrice)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#73849b] font-sans">SL</div>
                          <div className="text-[#ef4444] mt-0.5">
                            {formatPrice(rep.pair, rep.stopLoss)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#73849b] font-sans">TP1</div>
                          <div className="text-[#22c55e] mt-0.5">
                            {formatPrice(rep.pair, rep.takeProfit1)}
                          </div>
                        </div>
                      </div>

                      <div
                        className="h-1.5 w-full bg-[#1c2430] rounded-full overflow-hidden flex"
                        aria-label={`${rep.buyVotes} compra, ${rep.sellVotes} venda`}
                      >
                        <div
                          className="bg-[#22c55e] h-full"
                          style={{ width: `${(rep.buyVotes / rep.totalVotes) * 100}%` }}
                        />
                        <div
                          className="bg-[#475569] h-full"
                          style={{ width: `${(rep.waitVotes / rep.totalVotes) * 100}%` }}
                        />
                        <div
                          className="bg-[#ef4444] h-full"
                          style={{ width: `${(rep.sellVotes / rep.totalVotes) * 100}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                        <button
                          type="button"
                          onClick={() => handleCopy(rep)}
                          className="inline-flex items-center gap-1 text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                        >
                          {copiedPair === rep.pair ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#22c55e]" />
                              <span className="text-[#22c55e]">Copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copiar</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedPair(rep.pair)}
                          className="text-[#60a5fa] hover:text-[#93c5fd] font-medium cursor-pointer"
                        >
                          Detalhes
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {activeReport && (
              <aside className="xl:col-span-5 xl:sticky xl:top-20 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
                <div className="p-5 border-b border-[#202a38]">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-display text-2xl font-bold text-[#e5ebf3]">
                      {activeReport.pair}
                    </h2>
                    <div className="text-right">
                      <div
                        className={`font-display text-2xl font-bold ${
                          activeReport.action === 'BUY'
                            ? 'text-[#22c55e]'
                            : activeReport.action === 'SELL'
                            ? 'text-[#ef4444]'
                            : 'text-[#c8d3e1]'
                        }`}
                      >
                        {activeReport.label}
                      </div>
                      <div className="text-xs font-mono text-[#8b9bb0]">
                        {activeReport.buyVotes}C · {activeReport.sellVotes}V · {activeReport.waitVotes}N
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-[#1a222d] text-xs font-mono tabular-nums">
                    <div>
                      <span className="font-sans text-[#8b9bb0] block">Entrada</span>
                      <span className="text-sm font-semibold text-[#e5ebf3]">
                        {formatPrice(activeReport.pair, activeReport.entryPrice)}
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#8b9bb0] block">SL ({activeReport.stopLossPips.toFixed(1)}p)</span>
                      <span className="text-sm font-semibold text-[#ef4444]">
                        {formatPrice(activeReport.pair, activeReport.stopLoss)}
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#8b9bb0] block">TP1 ({activeReport.tp1Pips.toFixed(1)}p)</span>
                      <span className="text-sm font-semibold text-[#22c55e]">
                        {formatPrice(activeReport.pair, activeReport.takeProfit1)}
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#8b9bb0] block">TP2 ({activeReport.tp2Pips.toFixed(1)}p)</span>
                      <span className="text-sm font-semibold text-[#22c55e]">
                        {formatPrice(activeReport.pair, activeReport.takeProfit2)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-5">
                    {activeReport.action !== 'WAIT' && (
                      <button
                        type="button"
                        onClick={() => handleExecute(activeReport)}
                        className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-md cursor-pointer ${
                          activeReport.action === 'BUY'
                            ? 'bg-[#16a34a] hover:bg-[#15803d]'
                            : 'bg-[#dc2626] hover:bg-[#b91c1c]'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Executar {activeReport.label}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectPairForChart(activeReport.pair)}
                      className="px-4 py-2 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] cursor-pointer"
                    >
                      Gráfico
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(activeReport)}
                      className="px-3 py-2 text-xs font-medium text-[#c8d3e1] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] cursor-pointer"
                      aria-label="Copiar sinal"
                    >
                      {copiedPair === activeReport.pair ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-[#1a222d]">
                  {activeReport.votes.map((v) => (
                    <div
                      key={v.name}
                      className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="font-medium text-[#e5ebf3]">{v.name}</div>
                      <div className="text-right shrink-0">
                        <span
                          className={`font-semibold mr-2 ${
                            v.vote === 'BUY'
                              ? 'text-[#22c55e]'
                              : v.vote === 'SELL'
                              ? 'text-[#ef4444]'
                              : 'text-[#8b9bb0]'
                          }`}
                        >
                          {v.vote === 'BUY'
                            ? 'Compra'
                            : v.vote === 'SELL'
                            ? 'Venda'
                            : 'Neutro'}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#8b9bb0]">
                          {v.reading}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </aside>
            )}
          </div>
        </>
      )}
    </div>
  );
}
