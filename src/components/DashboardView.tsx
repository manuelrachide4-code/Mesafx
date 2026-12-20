import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Minus,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { getPairSpec } from '../engine/constants';
import {
  formatCurrency,
  formatDateTime,
  formatPercent,
  formatPips,
  formatPrice,
} from '../engine/format';
import { calculateUnrealizedPnL } from '../engine/risk';
import { buildPairSignalReport, SignalUserConfig } from '../engine/signals';
import {
  AccountState,
  Candle,
  ChartMarker,
  ClosedTrade,
  LiveFeedState,
  OpenPosition,
  OrderSide,
  PairSymbol,
  RiskConfig,
  SignalMode,
} from '../types/forex';
import { CandlestickChart, ChartOverlays } from './CandlestickChart';

interface DashboardViewProps {
  activePairs: PairSymbol[];
  signalUserConfig: SignalUserConfig;
  selectedPair: PairSymbol;
  onSelectPair: (pair: PairSymbol) => void;
  candlesByPair: Record<PairSymbol, Candle[]>;
  account: AccountState;
  equity: number;
  unrealizedPnl: number;
  openPositions: OpenPosition[];
  closedTrades: ClosedTrade[];
  risk: RiskConfig;
  onRefreshFeed: () => void;
  onClosePosition: (id: string) => void;
  onCloseAllPositions: () => void;
  onOpenManualOrder: (params: {
    pair: PairSymbol;
    side: OrderSide;
    lots: number;
    stopLossPips: number;
    takeProfitPips: number;
  }) => void;
  botBlockedReason: string | null;
  liveQuotes: Partial<Record<PairSymbol, number>>;
  liveFeed: LiveFeedState;
  signalMode?: SignalMode;
}

export function DashboardView({
  activePairs,
  signalUserConfig,
  selectedPair,
  onSelectPair,
  candlesByPair,
  account,
  equity,
  unrealizedPnl,
  openPositions,
  closedTrades,
  onRefreshFeed,
  onClosePosition,
  onCloseAllPositions,
  onOpenManualOrder,
  botBlockedReason,
  liveQuotes,
  liveFeed,
  signalMode = 'balanced',
}: DashboardViewProps) {
  const [overlays, setOverlays] = useState<ChartOverlays>({
    ema: true,
    bollinger: false,
    sr: true,
    signals: true,
    oscillator: 'rsi',
  });

  const [orderOpen, setOrderOpen] = useState(false);
  const [orderSide, setOrderSide] = useState<OrderSide>('BUY');
  const [orderLots, setOrderLots] = useState('0.25');
  const [orderSL, setOrderSL] = useState('25');
  const [orderTP, setOrderTP] = useState('50');
  const [orderError, setOrderError] = useState<string | null>(null);

  const activeCandles = candlesByPair[selectedPair] ?? [];
  const latestCandle = activeCandles[activeCandles.length - 1];
  const hasRealData = activeCandles.length > 0;

  const activeSignal = useMemo(
    () =>
      hasRealData
        ? buildPairSignalReport(
            selectedPair,
            activeCandles,
            liveQuotes[selectedPair],
            signalMode,
            signalUserConfig
          )
        : null,
    [selectedPair, activeCandles, liveQuotes, hasRealData, signalMode, signalUserConfig]
  );

  const dailyPnl = equity - account.dayStartBalance;
  const dailyPct =
    account.dayStartBalance > 0 ? (dailyPnl / account.dayStartBalance) * 100 : 0;
  const drawdownPct =
    account.peakEquity > 0
      ? Math.max(0, ((account.peakEquity - equity) / account.peakEquity) * 100)
      : 0;

  const winCount = closedTrades.filter((t) => t.netPnlUsd > 0).length;
  const winRate =
    closedTrades.length > 0 ? (winCount / closedTrades.length) * 100 : 0;

  const markers = useMemo<ChartMarker[]>(() => {
    const out: ChartMarker[] = [];
    for (const p of openPositions) {
      if (p.pair === selectedPair) {
        out.push({
          time: p.openTime,
          price: p.entryPrice,
          side: p.side,
          kind: 'entry',
          label: `${p.side === 'BUY' ? 'C' : 'V'} ${p.lots}`,
        });
      }
    }
    for (const t of closedTrades.slice(0, 40)) {
      if (t.pair === selectedPair) {
        out.push({
          time: t.openTime,
          price: t.entryPrice,
          side: t.side,
          kind: 'entry',
          label: t.side === 'BUY' ? 'C' : 'V',
        });
      }
    }
    return out;
  }, [openPositions, closedTrades, selectedPair]);

  const scannerRows = useMemo(() => {
    return activePairs.map((pair) => {
      const candles = candlesByPair[pair] ?? [];
      const spec = getPairSpec(pair);
      const live = liveQuotes[pair];
      const last = candles[candles.length - 1];
      const prev24 = candles[Math.max(0, candles.length - 21)];
      const current = live ?? last?.close ?? null;
      const spreadPrice = spec.baseSpreadPips * spec.pipSize;
      const bid = current !== null ? current - spreadPrice / 2 : null;
      const ask = current !== null ? current + spreadPrice / 2 : null;
      const changePct =
        current !== null && prev24 && prev24.close > 0
          ? ((current - prev24.close) / prev24.close) * 100
          : null;
      const consensus =
        candles.length > 0
          ? buildPairSignalReport(pair, candles, live, signalMode, signalUserConfig)
          : null;
      const rsiVote = consensus?.votes.find((v) => v.name.startsWith('RSI'));

      return {
        pair,
        bid,
        ask,
        spreadPips: spec.baseSpreadPips,
        changePct,
        rsi: rsiVote?.reading ?? '—',
        signal: consensus?.action ?? 'WAIT',
        votesText: consensus ? `${consensus.buyVotes}C · ${consensus.sellVotes}V` : '—',
      };
    });
  }, [candlesByPair, liveQuotes, signalMode]);

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const lots = Number(orderLots);
    const sl = Number(orderSL);
    const tp = Number(orderTP);
    if (!Number.isFinite(lots) || lots < 0.01 || lots > 50) {
      setOrderError('Lote inválido (0,01–50).');
      return;
    }
    if (!Number.isFinite(sl) || sl < 5 || sl > 500) {
      setOrderError('Stop Loss inválido (5–500 pips).');
      return;
    }
    if (!Number.isFinite(tp) || tp < 5 || tp > 1000) {
      setOrderError('Take Profit inválido (5–1000 pips).');
      return;
    }
    setOrderError(null);
    onOpenManualOrder({
      pair: selectedPair,
      side: orderSide,
      lots: Number(lots.toFixed(2)),
      stopLossPips: sl,
      takeProfitPips: tp,
    });
    setOrderOpen(false);
  };

  return (
    <div className="space-y-5">
      {botBlockedReason && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-[#1e1512] border border-[#7c2d12] rounded-md text-xs text-[#fdba74]"
        >
          {botBlockedReason}
        </div>
      )}

      {/* KPI Strip */}
      <section
        aria-label="Resumo da conta"
        className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 bg-[#11161e] border border-[#202a38] rounded-md divide-y md:divide-y-0 md:divide-x divide-[#202a38]"
      >
        <div className="px-4 py-3.5">
          <div className="text-xs text-[#8b9bb0]">Patrimônio</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#e5ebf3]">
            {formatCurrency(equity)}
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-xs text-[#8b9bb0]">P&L Aberto</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
              unrealizedPnl > 0
                ? 'text-[#22c55e]'
                : unrealizedPnl < 0
                ? 'text-[#ef4444]'
                : 'text-[#e5ebf3]'
            }`}
          >
            {formatCurrency(unrealizedPnl, true)}
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-xs text-[#8b9bb0]">Dia</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
              dailyPnl > 0
                ? 'text-[#22c55e]'
                : dailyPnl < 0
                ? 'text-[#ef4444]'
                : 'text-[#e5ebf3]'
            }`}
          >
            {formatPercent(dailyPct)}
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-xs text-[#8b9bb0]">Drawdown</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
              drawdownPct > 4 ? 'text-[#ef4444]' : drawdownPct > 1.5 ? 'text-[#f59e0b]' : 'text-[#e5ebf3]'
            }`}
          >
            -{drawdownPct.toFixed(2).replace('.', ',')}%
          </div>
        </div>

        <div className="px-4 py-3.5 col-span-2 md:col-span-1">
          <div className="text-xs text-[#8b9bb0]">Acerto</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#e5ebf3]">
            {closedTrades.length > 0 ? `${winRate.toFixed(1).replace('.', ',')}%` : '—'}
          </div>
        </div>
      </section>

      {/* Main Chart Workspace */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#202a38]">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="chart-pair-select" className="sr-only">
              Par de moedas
            </label>
            <select
              id="chart-pair-select"
              value={selectedPair}
              onChange={(e) => onSelectPair(e.target.value as PairSymbol)}
              className="bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-1.5 text-sm font-mono font-medium text-[#e5ebf3]"
            >
              {activePairs.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <span className="font-mono text-xs text-[#8b9bb0]">D1 · FastForex</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOverlays((o) => ({ ...o, ema: !o.ema }))}
              className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                overlays.ema
                  ? 'bg-[#1a2433] border-[#334866] text-[#93c5fd]'
                  : 'bg-transparent border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              EMAs
            </button>
            <button
              type="button"
              onClick={() => setOverlays((o) => ({ ...o, bollinger: !o.bollinger }))}
              className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                overlays.bollinger
                  ? 'bg-[#1a2433] border-[#334866] text-[#93c5fd]'
                  : 'bg-transparent border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              Bollinger
            </button>
            <button
              type="button"
              onClick={() => setOverlays((o) => ({ ...o, sr: !o.sr }))}
              className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                overlays.sr
                  ? 'bg-[#1a2433] border-[#334866] text-[#93c5fd]'
                  : 'bg-transparent border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              S/R
            </button>
            <button
              type="button"
              onClick={() =>
                setOverlays((o) => ({
                  ...o,
                  oscillator:
                    o.oscillator === 'rsi'
                      ? 'macd'
                      : o.oscillator === 'macd'
                      ? 'none'
                      : 'rsi',
                }))
              }
              className="px-2.5 py-1.5 text-xs rounded-md border border-[#202a38] text-[#c8d3e1] hover:bg-[#161d27] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {overlays.oscillator === 'rsi'
                ? 'RSI'
                : overlays.oscillator === 'macd'
                ? 'MACD'
                : 'Osc'}
            </button>

            <button
              type="button"
              onClick={onRefreshFeed}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Atualizar</span>
            </button>

            <button
              type="button"
              disabled={!hasRealData}
              onClick={() => setOrderOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Ordem</span>
            </button>
          </div>
        </div>

        {/* Verdict Row */}
        {activeSignal && (
          <div className="px-4 py-2.5 border-b border-[#202a38] bg-[#0d1219] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <span
                className={`font-display text-sm font-bold ${
                  activeSignal.action === 'BUY'
                    ? 'text-[#22c55e]'
                    : activeSignal.action === 'SELL'
                    ? 'text-[#ef4444]'
                    : 'text-[#c8d3e1]'
                }`}
              >
                {activeSignal.label}
              </span>
              <span className="font-mono tabular-nums text-[#8b9bb0]">
                {activeSignal.buyVotes}C · {activeSignal.sellVotes}V · {activeSignal.waitVotes}N
              </span>
            </div>

            <div className="flex items-center gap-4 font-mono tabular-nums text-[11px]">
              <span>
                <span className="font-sans text-[#73849b]">SL </span>
                <span className="text-[#ef4444]">
                  {formatPrice(selectedPair, activeSignal.stopLoss)}
                </span>
              </span>
              <span>
                <span className="font-sans text-[#73849b]">TP1 </span>
                <span className="text-[#22c55e]">
                  {formatPrice(selectedPair, activeSignal.takeProfit1)}
                </span>
              </span>
              {latestCandle && (
                <span className="text-[#8b9bb0]">{formatDateTime(latestCandle.time)} UTC</span>
              )}
            </div>
          </div>
        )}

        {hasRealData ? (
          <CandlestickChart
            pair={selectedPair}
            timeframe="D1"
            candles={activeCandles}
            positions={openPositions}
            markers={markers}
            overlays={overlays}
            height={420}
          />
        ) : (
          <div className="h-80 flex flex-col items-center justify-center gap-3 text-sm text-[#8b9bb0] px-4 text-center">
            <span>
              {liveFeed.source === 'loading'
                ? 'A carregar gráfico FastForex...'
                : liveFeed.source === 'error'
                ? liveFeed.message || 'Falha ao ligar à FastForex.'
                : 'Configure FASTFOREX_API_KEY em Secrets ou Vercel Environment Variables para ver o gráfico real.'}
            </span>
          </div>
        )}
      </section>

      {/* Manual Order Dialog */}
      {orderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-order-title"
        >
          <form
            onSubmit={handleSubmitOrder}
            className="w-full max-w-md bg-[#11161e] border border-[#2a384c] rounded-md p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 id="manual-order-title" className="font-display text-base font-semibold text-[#e5ebf3]">
                Ordem · {selectedPair}
              </h2>
              <button
                type="button"
                onClick={() => setOrderOpen(false)}
                aria-label="Fechar"
                className="p-1 text-[#8b9bb0] hover:text-[#e5ebf3]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOrderSide('BUY')}
                className={`py-2.5 text-xs font-semibold rounded-md border cursor-pointer ${
                  orderSide === 'BUY'
                    ? 'bg-[#143022] border-[#16a34a] text-[#4ade80]'
                    : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0]'
                }`}
              >
                COMPRA
              </button>
              <button
                type="button"
                onClick={() => setOrderSide('SELL')}
                className={`py-2.5 text-xs font-semibold rounded-md border cursor-pointer ${
                  orderSide === 'SELL'
                    ? 'bg-[#35171a] border-[#dc2626] text-[#f87171]'
                    : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0]'
                }`}
              >
                VENDA
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="order-lots" className="block text-xs text-[#8b9bb0] mb-1">
                  Lotes
                </label>
                <input
                  id="order-lots"
                  type="number"
                  step="0.01"
                  value={orderLots}
                  onChange={(e) => setOrderLots(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
              <div>
                <label htmlFor="order-sl" className="block text-xs text-[#8b9bb0] mb-1">
                  SL (pips)
                </label>
                <input
                  id="order-sl"
                  type="number"
                  step="1"
                  value={orderSL}
                  onChange={(e) => setOrderSL(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
              <div>
                <label htmlFor="order-tp" className="block text-xs text-[#8b9bb0] mb-1">
                  TP (pips)
                </label>
                <input
                  id="order-tp"
                  type="number"
                  step="1"
                  value={orderTP}
                  onChange={(e) => setOrderTP(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
            </div>

            {orderError && (
              <p className="text-xs text-[#f87171]" role="alert">
                {orderError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setOrderOpen(false)}
                className="px-4 py-2 text-xs font-medium text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className={`px-4 py-2 text-xs font-semibold text-white rounded-md cursor-pointer ${
                  orderSide === 'BUY'
                    ? 'bg-[#16a34a] hover:bg-[#15803d]'
                    : 'bg-[#dc2626] hover:bg-[#b91c1c]'
                }`}
              >
                Executar {orderSide === 'BUY' ? 'Compra' : 'Venda'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Open Positions */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[#202a38] flex items-center justify-between gap-4">
          <h2 className="font-display text-sm font-semibold text-[#e5ebf3]">
            Posições ({openPositions.length})
          </h2>
          {openPositions.length > 0 && (
            <button
              type="button"
              onClick={onCloseAllPositions}
              className="text-xs font-medium text-[#f87171] hover:text-[#fca5a5] cursor-pointer"
            >
              Fechar todas
            </button>
          )}
        </div>

        {openPositions.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-[#8b9bb0]">
            Sem posições abertas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#202a38] text-[11px] font-medium text-[#8b9bb0]">
                  <th className="py-2.5 px-4">Par</th>
                  <th className="py-2.5 px-3">Tipo</th>
                  <th className="py-2.5 px-3 text-right">Lotes</th>
                  <th className="py-2.5 px-3 text-right">Entrada</th>
                  <th className="py-2.5 px-3 text-right">Atual</th>
                  <th className="py-2.5 px-3 text-right">SL</th>
                  <th className="py-2.5 px-3 text-right">TP</th>
                  <th className="py-2.5 px-3 text-right">Pips</th>
                  <th className="py-2.5 px-3 text-right">P&L</th>
                  <th className="py-2.5 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a222d] text-xs font-mono tabular-nums">
                {openPositions.map((pos) => {
                  const { pips, pnlUsd } = calculateUnrealizedPnL(
                    pos.pair,
                    pos.side,
                    pos.lots,
                    pos.entryPrice,
                    pos.currentPrice
                  );
                  const isPos = pnlUsd >= 0;
                  return (
                    <tr key={pos.id} className="hover:bg-[#161d27]/70">
                      <td className="py-2.5 px-4 font-medium text-[#e5ebf3]">
                        <button
                          type="button"
                          onClick={() => onSelectPair(pos.pair)}
                          className="hover:text-[#60a5fa] cursor-pointer"
                        >
                          {pos.pair}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <span
                          className={
                            pos.side === 'BUY' ? 'text-[#4ade80] font-medium' : 'text-[#f87171] font-medium'
                          }
                        >
                          {pos.side === 'BUY' ? 'Compra' : 'Venda'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                        {pos.lots.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                        {formatPrice(pos.pair, pos.entryPrice)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#e5ebf3]">
                        {formatPrice(pos.pair, pos.currentPrice)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#8b9bb0]">
                        {formatPrice(pos.pair, pos.stopLoss)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#8b9bb0]">
                        {formatPrice(pos.pair, pos.takeProfit)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          isPos ? 'text-[#22c55e]' : 'text-[#ef4444]'
                        }`}
                      >
                        {formatPips(pips)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          isPos ? 'text-[#22c55e]' : 'text-[#ef4444]'
                        }`}
                      >
                        {formatCurrency(pnlUsd, true)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => onClosePosition(pos.id)}
                          aria-label={`Fechar ${pos.pair}`}
                          className="text-xs font-medium text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                        >
                          Fechar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Scanner */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[#202a38]">
          <h2 className="font-display text-sm font-semibold text-[#e5ebf3]">
            Scanner
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#202a38] text-[11px] font-medium text-[#8b9bb0]">
                <th className="py-2.5 px-4">Par</th>
                <th className="py-2.5 px-3 text-right">Bid</th>
                <th className="py-2.5 px-3 text-right">Ask</th>
                <th className="py-2.5 px-3 text-right">Var.</th>
                <th className="py-2.5 px-3 text-right">RSI</th>
                <th className="py-2.5 px-3">Sinal</th>
                <th className="py-2.5 px-4 text-right">Votos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a222d] text-xs font-mono tabular-nums">
              {scannerRows.map((row) => (
                <tr
                  key={row.pair}
                  onClick={() => onSelectPair(row.pair)}
                  className={`cursor-pointer transition-colors ${
                    row.pair === selectedPair ? 'bg-[#172130]' : 'hover:bg-[#161d27]/70'
                  }`}
                >
                  <td className="py-2.5 px-4 font-semibold text-[#e5ebf3]">
                    {row.pair}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                    {row.bid !== null ? formatPrice(row.pair, row.bid) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                    {row.ask !== null ? formatPrice(row.pair, row.ask) : '—'}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right ${
                      row.changePct === null
                        ? 'text-[#8b9bb0]'
                        : row.changePct > 0
                        ? 'text-[#22c55e]'
                        : row.changePct < 0
                        ? 'text-[#ef4444]'
                        : 'text-[#8b9bb0]'
                    }`}
                  >
                    {row.changePct !== null ? formatPercent(row.changePct) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                    {row.rsi}
                  </td>
                  <td className="py-2.5 px-3 font-sans">
                    {row.signal === 'BUY' && (
                      <span className="inline-flex items-center gap-1 text-[#4ade80] font-medium">
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        Compra
                      </span>
                    )}
                    {row.signal === 'SELL' && (
                      <span className="inline-flex items-center gap-1 text-[#f87171] font-medium">
                        <ArrowDownRight className="w-3.5 h-3.5" />
                        Venda
                      </span>
                    )}
                    {row.signal === 'WAIT' && (
                      <span className="inline-flex items-center gap-1 text-[#8b9bb0]">
                        <Minus className="w-3 h-3" />
                        Aguardar
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#8b9bb0]">
                    {row.votesText}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
