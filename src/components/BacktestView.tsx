import { useMemo, useState } from 'react';
import { Download, Play, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { PAIR_LIST } from '../engine/constants';
import { runBacktest, runOptimization } from '../engine/backtester';
import { convertSeriesToCandles, FastForexPoint } from '../engine/fastforex';
import {
  exportTradesToCSV,
  formatCurrency,
  formatDateTime,
  formatPercent,
  formatPips,
  formatPrice,
} from '../engine/format';
import {
  BacktestResult,
  Candle,
  LiveFeedState,
  OptimizationCell,
  OptimizationResult,
  PairSymbol,
  StrategyConfig,
} from '../types/forex';
import { EquityCurveChart } from './EquityCurveChart';

interface BacktestViewProps {
  activePairs?: PairSymbol[];
  strategies: StrategyConfig[];
  initialStrategyId: string | null;
  candlesByPair: Record<PairSymbol, Candle[]>;
  liveFeed: LiveFeedState;
  onRefreshFeed: () => void;
  onApplyOptimizedParams: (
    strategyId: string,
    patch: Partial<StrategyConfig['params']>
  ) => void;
}

export function BacktestView({
  activePairs = PAIR_LIST,
  strategies,
  initialStrategyId,
  candlesByPair,
  liveFeed,
  onRefreshFeed,
  onApplyOptimizedParams,
}: BacktestViewProps) {
  const [strategyId, setStrategyId] = useState(
    initialStrategyId ?? strategies[0]?.id ?? ''
  );
  const [pair, setPair] = useState<PairSymbol>('EUR/USD');
  const [days, setDays] = useState(180);
  const [initialCapital, setInitialCapital] = useState(100000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [spreadPips, setSpreadPips] = useState(0.9);
  const [commission, setCommission] = useState(7.0);
  const [slippage, setSlippage] = useState(0.2);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.id === strategyId) ?? strategies[0],
    [strategies, strategyId]
  );

  const [result, setResult] = useState<BacktestResult | null>(null);
  const [optimization, setOptimization] = useState<OptimizationResult | null>(
    null
  );
  const [appliedNote, setAppliedNote] = useState<string | null>(null);

  const hasLiveFeed = liveFeed.source === 'fastforex';
  const baseCandles = candlesByPair[pair] ?? [];

  const fetchCandlesForBacktest = async (): Promise<Candle[] | null> => {
    setHistoryError(null);
    if (days === 180 && baseCandles.length >= 60) {
      return baseCandles;
    }
    setLoadingHistory(true);
    try {
      const resp = await fetch(
        `/api/forex/history?pair=${encodeURIComponent(pair)}&days=${days}`
      );
      const data = (await resp.json()) as {
        source: string;
        points?: FastForexPoint[];
        message?: string;
      };
      if (data.source === 'fastforex' && Array.isArray(data.points) && data.points.length > 0) {
        return convertSeriesToCandles(data.points, pair);
      }
      setHistoryError(data.message ?? 'Sem histórico disponível na FastForex.');
      return null;
    } catch {
      setHistoryError('Falha ao obter histórico da FastForex.');
      return null;
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleRun = async () => {
    if (!selectedStrategy) return;
    setAppliedNote(null);
    const candles = await fetchCandlesForBacktest();
    if (!candles || candles.length < 10) {
      if (!historyError) setHistoryError('Histórico insuficiente para backtest.');
      return;
    }
    const res = runBacktest(
      selectedStrategy,
      {
        strategyId: selectedStrategy.id,
        pair,
        timeframe: 'D1',
        bars: candles.length,
        initialCapital: Math.max(100, initialCapital),
        riskPct: Math.max(0.1, Math.min(5, riskPct)),
        spreadPips: Math.max(0, spreadPips),
        commissionPerLot: Math.max(0, commission),
        slippagePips: Math.max(0, slippage),
        seedOffset: 0,
      },
      candles
    );
    setResult(res);
  };

  const handleOptimize = async () => {
    if (!selectedStrategy) return;
    setAppliedNote(null);
    const candles = await fetchCandlesForBacktest();
    if (!candles || candles.length < 10) {
      if (!historyError) setHistoryError('Histórico insuficiente para otimizar.');
      return;
    }
    const opt = runOptimization(
      selectedStrategy,
      {
        strategyId: selectedStrategy.id,
        pair,
        timeframe: 'D1',
        bars: candles.length,
        initialCapital: Math.max(100, initialCapital),
        riskPct: Math.max(0.1, Math.min(5, riskPct)),
        spreadPips: Math.max(0, spreadPips),
        commissionPerLot: Math.max(0, commission),
        slippagePips: Math.max(0, slippage),
        seedOffset: 0,
      },
      candles
    );
    setOptimization(opt);
  };

  const handleApplyCell = (cell: OptimizationCell) => {
    if (!optimization || !selectedStrategy) return;
    const patch = {
      [optimization.fastKey]: cell.fastParam,
      [optimization.slowKey]: cell.slowParam,
    } as Partial<StrategyConfig['params']>;
    onApplyOptimizedParams(selectedStrategy.id, patch);
    setAppliedNote(
      `${optimization.fastLabel}: ${cell.fastParam} · ${optimization.slowLabel}: ${cell.slowParam}`
    );
  };

  const metrics = result?.metrics;

  return (
    <div className="space-y-6">
      {/* Configuration Bar */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
            Backtest · FastForex D1
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasLiveFeed || loadingHistory}
              onClick={() => void handleOptimize()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Otimizar</span>
            </button>
            <button
              type="button"
              disabled={!hasLiveFeed || loadingHistory}
              onClick={() => void handleRun()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{loadingHistory ? 'Carregando...' : 'Executar'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-3 pt-3 border-t border-[#202a38]">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="col-span-2">
              <label htmlFor="bt-strat" className="block text-[11px] text-[#8b9bb0] mb-1">
                Estratégia
              </label>
              <select
                id="bt-strat"
                value={strategyId}
                onChange={(e) => setStrategyId(e.target.value)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs text-[#e5ebf3]"
              >
                {strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bt-pair" className="block text-[11px] text-[#8b9bb0] mb-1">
                Par
              </label>
              <select
                id="bt-pair"
                value={pair}
                onChange={(e) => setPair(e.target.value as PairSymbol)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#e5ebf3]"
              >
                {activePairs.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bt-days" className="block text-[11px] text-[#8b9bb0] mb-1">
                Período (dias)
              </label>
              <select
                id="bt-days"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              >
                <option value={14}>14</option>
                <option value={90}>90</option>
                <option value={180}>180</option>
                <option value={365}>365</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div>
              <label htmlFor="bt-cap" className="block text-[11px] text-[#8b9bb0] mb-1">
                Capital (USD)
              </label>
              <input
                id="bt-cap"
                type="number"
                step="1000"
                value={initialCapital}
                onChange={(e) => setInitialCapital(Number(e.target.value) || 100000)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>

            <div>
              <label htmlFor="bt-risk" className="block text-[11px] text-[#8b9bb0] mb-1">
                Risco (%)
              </label>
              <input
                id="bt-risk"
                type="number"
                step="0.1"
                min="0.1"
                max="5"
                value={riskPct}
                onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>

            <div>
              <label htmlFor="bt-spread" className="block text-[11px] text-[#8b9bb0] mb-1">
                Spread (pips)
              </label>
              <input
                id="bt-spread"
                type="number"
                step="0.1"
                min="0"
                max="5"
                value={spreadPips}
                onChange={(e) => setSpreadPips(Number(e.target.value) || 0)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>

            <div>
              <label htmlFor="bt-comm" className="block text-[11px] text-[#8b9bb0] mb-1">
                Comissão ($/lote)
              </label>
              <input
                id="bt-comm"
                type="number"
                step="0.5"
                min="0"
                value={commission}
                onChange={(e) => setCommission(Number(e.target.value) || 0)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>

            <div>
              <label htmlFor="bt-slip" className="block text-[11px] text-[#8b9bb0] mb-1">
                Slippage (pips)
              </label>
              <input
                id="bt-slip"
                type="number"
                step="0.1"
                min="0"
                value={slippage}
                onChange={(e) => setSlippage(Number(e.target.value) || 0)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>
          </div>
        </div>

        {historyError && (
          <div role="alert" className="text-xs text-[#f87171]">
            {historyError}
          </div>
        )}
      </section>

      {!hasLiveFeed ? (
        <section className="bg-[#11161e] border border-[#202a38] rounded-md p-8 text-center space-y-3">
          <div className="text-sm text-[#e5ebf3] font-medium">
            {liveFeed.source === 'loading'
              ? 'Carregando histórico FastForex...'
              : liveFeed.source === 'error'
              ? liveFeed.message || 'Falha ao ligar à FastForex.'
              : 'Configure FASTFOREX_API_KEY em Secrets ou Vercel Environment Variables para executar backtests.'}
          </div>
          {liveFeed.source !== 'loading' && (
            <button
              type="button"
              onClick={onRefreshFeed}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tentar ligação</span>
            </button>
          )}
        </section>
      ) : !result || !metrics ? (
        <section className="bg-[#11161e] border border-[#202a38] rounded-md p-8 text-center text-sm text-[#8b9bb0]">
          Selecione par e estratégia e clique em Executar.
        </section>
      ) : (
        <>
          <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 bg-[#11161e] border border-[#202a38] rounded-md divide-y md:divide-y-0 md:divide-x divide-[#202a38]">
            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Lucro líquido</div>
              <div
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                  metrics.netProfitUsd >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                }`}
              >
                {formatCurrency(metrics.netProfitUsd, true)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                {formatPercent(metrics.netProfitPct)}
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Fator de lucro</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e5ebf3]">
                {metrics.profitFactor.toFixed(2).replace('.', ',')}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                R:R {metrics.avgRR.toFixed(2).replace('.', ',')}
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Acerto</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e5ebf3]">
                {metrics.winRatePct.toFixed(1).replace('.', ',')}%
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                {metrics.wins}V · {metrics.losses}D ({metrics.totalTrades})
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Drawdown máx.</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#ef4444]">
                -{metrics.maxDrawdownPct.toFixed(2).replace('.', ',')}%
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                {formatCurrency(metrics.maxDrawdownUsd)}
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Sharpe</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e5ebf3]">
                {metrics.sharpeRatio.toFixed(2).replace('.', ',')}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                {metrics.maxConsecutiveWins}V / {metrics.maxConsecutiveLosses}D
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs text-[#8b9bb0]">Expectativa</div>
              <div
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                  metrics.expectancyUsd >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                }`}
              >
                {formatCurrency(metrics.expectancyUsd, true)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[#73849b]">
                {metrics.avgDurationBars.toFixed(1)} velas
              </div>
            </div>
          </section>

          <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#202a38] flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
                Patrimônio · {result.strategyName} ({result.config.pair} D1)
              </h3>
              <span className="text-xs text-[#8b9bb0]">Buy & Hold (cinza)</span>
            </div>
            <EquityCurveChart
              points={result.equityCurve}
              initialCapital={result.config.initialCapital}
              height={320}
            />
          </section>

          {optimization && (
            <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[#202a38] flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
                  Otimização ({optimization.fastLabel} × {optimization.slowLabel})
                </h3>
                {appliedNote && (
                  <span className="text-xs text-[#4ade80]">Aplicado: {appliedNote}</span>
                )}
              </div>

              <div className="overflow-x-auto p-4">
                <table className="w-full border-collapse text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="text-[#8b9bb0]">
                      <th className="p-2 text-left font-sans font-medium">
                        {optimization.fastLabel} \ {optimization.slowLabel}
                      </th>
                      {optimization.slowValues.map((sv) => (
                        <th key={sv} className="p-2 text-center font-medium">
                          {sv}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {optimization.fastValues.map((fv) => (
                      <tr key={fv}>
                        <td className="p-2 font-medium text-[#c8d3e1]">{fv}</td>
                        {optimization.slowValues.map((sv) => {
                          const cell = optimization.cells.find(
                            (c) => c.fastParam === fv && c.slowParam === sv
                          );
                          if (!cell) return <td key={sv} className="p-2">—</td>;
                          const isBest =
                            optimization.bestCell?.fastParam === fv &&
                            optimization.bestCell?.slowParam === sv;
                          const bg =
                            cell.netProfitPct >= 3
                              ? 'bg-[#122e1f] text-[#4ade80]'
                              : cell.netProfitPct > 0
                              ? 'bg-[#13221c] text-[#86efac]'
                              : cell.netProfitPct < -2
                              ? 'bg-[#2f1517] text-[#f87171]'
                              : 'bg-[#191f28] text-[#c8d3e1]';
                          return (
                            <td key={sv} className="p-1.5">
                              <button
                                type="button"
                                onClick={() => handleApplyCell(cell)}
                                className={`w-full rounded-md px-3 py-2 text-center transition-colors cursor-pointer border ${bg} ${
                                  isBest
                                    ? 'border-[#3b82f6] ring-1 ring-[#3b82f6]/50'
                                    : 'border-[#202a38] hover:border-[#3b82f6]'
                                }`}
                              >
                                <div className="font-semibold">
                                  {formatPercent(cell.netProfitPct)}
                                </div>
                                <div className="text-[10px] opacity-80">
                                  Sh {cell.sharpeRatio.toFixed(2)} · {cell.trades}
                                </div>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[#202a38] flex items-center justify-between gap-4">
              <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
                Operações ({result.trades.length})
              </h3>
              {result.trades.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    exportTradesToCSV(
                      result.trades,
                      `backtest-${result.config.pair.replace('/', '')}-D1.csv`
                    )
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#c8d3e1] hover:text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exportar CSV</span>
                </button>
              )}
            </div>

            {result.trades.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#8b9bb0]">
                Sem operações no período.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#11161e]">
                    <tr className="border-b border-[#202a38] text-[11px] font-medium text-[#8b9bb0]">
                      <th className="py-2.5 px-4">Abertura (UTC)</th>
                      <th className="py-2.5 px-3">Tipo</th>
                      <th className="py-2.5 px-3 text-right">Lotes</th>
                      <th className="py-2.5 px-3 text-right">Entrada</th>
                      <th className="py-2.5 px-3 text-right">Saída</th>
                      <th className="py-2.5 px-3 text-right">Pips</th>
                      <th className="py-2.5 px-3 text-right">R</th>
                      <th className="py-2.5 px-3 text-right">Resultado</th>
                      <th className="py-2.5 px-4">Saída</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1a222d] text-xs font-mono tabular-nums">
                    {result.trades.map((t) => (
                      <tr key={t.id} className="hover:bg-[#161d27]/70">
                        <td className="py-2 px-4 text-[#8b9bb0]">
                          {formatDateTime(t.openTime)}
                        </td>
                        <td className="py-2 px-3 font-sans">
                          <span
                            className={
                              t.side === 'BUY' ? 'text-[#4ade80]' : 'text-[#f87171]'
                            }
                          >
                            {t.side === 'BUY' ? 'Compra' : 'Venda'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-[#c8d3e1]">
                          {t.lots.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#c8d3e1]">
                          {formatPrice(t.pair, t.entryPrice)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#c8d3e1]">
                          {formatPrice(t.pair, t.exitPrice)}
                        </td>
                        <td
                          className={`py-2 px-3 text-right ${
                            t.pips >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                          }`}
                        >
                          {formatPips(t.pips)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#8b9bb0]">
                          {t.rMultiple > 0 ? `+${t.rMultiple.toFixed(2)}` : t.rMultiple.toFixed(2)}R
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-semibold ${
                            t.netPnlUsd >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                          }`}
                        >
                          {formatCurrency(t.netPnlUsd, true)}
                        </td>
                        <td className="py-2 px-4 font-sans text-[#8b9bb0]">
                          {t.exitReason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
