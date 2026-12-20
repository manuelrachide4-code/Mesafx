import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { PAIR_LIST } from '../engine/constants';
import {
  exportTradesToCSV,
  formatCurrency,
  formatDateTime,
  formatPips,
  formatPrice,
} from '../engine/format';
import { BotEventLog, ClosedTrade, PairSymbol } from '../types/forex';

interface HistoryViewProps {
  activePairs?: PairSymbol[];
  closedTrades: ClosedTrade[];
  eventLogs: BotEventLog[];
}

export function HistoryView({
  activePairs = PAIR_LIST,
  closedTrades,
  eventLogs,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [pairFilter, setPairFilter] = useState<'ALL' | PairSymbol>('ALL');
  const [resultFilter, setResultFilter] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return closedTrades.filter((t) => {
      if (pairFilter !== 'ALL' && t.pair !== pairFilter) return false;
      if (resultFilter === 'WIN' && t.netPnlUsd <= 0) return false;
      if (resultFilter === 'LOSS' && t.netPnlUsd > 0) return false;
      if (sideFilter !== 'ALL' && t.side !== sideFilter) return false;
      if (
        q &&
        !t.pair.toLowerCase().includes(q) &&
        !t.strategyName.toLowerCase().includes(q) &&
        !t.exitReason.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [closedTrades, search, pairFilter, resultFilter, sideFilter]);

  const byPairStats = useMemo(() => {
    const map = new Map<
      PairSymbol,
      { pair: PairSymbol; trades: number; wins: number; net: number; pips: number }
    >();
    for (const t of closedTrades) {
      const cur = map.get(t.pair) ?? {
        pair: t.pair,
        trades: 0,
        wins: 0,
        net: 0,
        pips: 0,
      };
      cur.trades += 1;
      if (t.netPnlUsd > 0) cur.wins += 1;
      cur.net += t.netPnlUsd;
      cur.pips += t.pips;
      map.set(t.pair, cur);
    }
    return [...map.values()].sort((a, b) => b.net - a.net);
  }, [closedTrades]);

  const totalNet = filtered.reduce((s, t) => s + t.netPnlUsd, 0);

  return (
    <div className="space-y-6">
      {/* Closed Trades Filter & Table */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#202a38] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Operações Encerradas ({filtered.length})
            </h2>
            <p className="text-xs text-[#8b9bb0] mt-0.5 font-mono tabular-nums">
              Resultado filtrado:{' '}
              <span className={totalNet >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'}>
                {formatCurrency(totalNet, true)}
              </span>
            </p>
          </div>

          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => exportTradesToCSV(filtered, 'mesafx-historico-operacoes.csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>

        {/* Filters */}
        <div className="px-5 py-3 border-b border-[#202a38] flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#73849b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar par ou estratégia..."
              aria-label="Buscar operações"
              className="w-full bg-[#0b0f14] border border-[#293546] rounded-md pl-8 pr-3 py-1.5 text-xs text-[#e5ebf3] placeholder:text-[#66778d] focus:outline-none focus:ring-1 focus:ring-[#3b82f6]"
            />
          </div>

          <select
            aria-label="Filtrar por par"
            value={pairFilter}
            onChange={(e) => setPairFilter(e.target.value as 'ALL' | PairSymbol)}
            className="bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#e5ebf3]"
          >
            <option value="ALL">Todos os pares</option>
            {activePairs.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por resultado"
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value as 'ALL' | 'WIN' | 'LOSS')}
            className="bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs text-[#e5ebf3]"
          >
            <option value="ALL">Todos resultados</option>
            <option value="WIN">Apenas lucro</option>
            <option value="LOSS">Apenas prejuízo</option>
          </select>

          <select
            aria-label="Filtrar por direção"
            value={sideFilter}
            onChange={(e) => setSideFilter(e.target.value as 'ALL' | 'BUY' | 'SELL')}
            className="bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs text-[#e5ebf3]"
          >
            <option value="ALL">Compra e Venda</option>
            <option value="BUY">Apenas Compra</option>
            <option value="SELL">Apenas Venda</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#8b9bb0]">
            Sem operações.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#202a38] text-[11px] font-medium text-[#8b9bb0]">
                  <th className="py-2.5 px-4">Fechamento (UTC)</th>
                  <th className="py-2.5 px-3">Par</th>
                  <th className="py-2.5 px-3">Tipo</th>
                  <th className="py-2.5 px-3 text-right">Lotes</th>
                  <th className="py-2.5 px-3 text-right">Entrada</th>
                  <th className="py-2.5 px-3 text-right">Saída</th>
                  <th className="py-2.5 px-3 text-right">Pips</th>
                  <th className="py-2.5 px-3 text-right">Resultado</th>
                  <th className="py-2.5 px-3">Estratégia</th>
                  <th className="py-2.5 px-4">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a222d] text-xs font-mono tabular-nums">
                {filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-[#161d27]/70">
                    <td className="py-2.5 px-4 text-[#8b9bb0] whitespace-nowrap">
                      {formatDateTime(t.closeTime)}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#e5ebf3]">
                      {t.pair}
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      <span
                        className={
                          t.side === 'BUY' ? 'text-[#4ade80]' : 'text-[#f87171]'
                        }
                      >
                        {t.side === 'BUY' ? 'Compra' : 'Venda'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                      {t.lots.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                      {formatPrice(t.pair, t.entryPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                      {formatPrice(t.pair, t.exitPrice)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right ${
                        t.pips >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                      }`}
                    >
                      {formatPips(t.pips)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-semibold ${
                        t.netPnlUsd >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                      }`}
                    >
                      {formatCurrency(t.netPnlUsd, true)}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-[#c8d3e1] max-w-[180px] truncate">
                      {t.strategyName}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-[#8b9bb0]">
                      {t.exitReason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bottom Split: Performance by Pair + Execution Event Log */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-5 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-4 py-3 border-b border-[#202a38]">
            <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
              Desempenho por Par
            </h3>
          </div>
          {byPairStats.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8b9bb0]">
              Sem operações encerradas ainda.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-[#202a38] text-[11px] font-sans font-medium text-[#8b9bb0]">
                    <th className="py-2.5 px-4">Par</th>
                    <th className="py-2.5 px-3 text-right">Ops</th>
                    <th className="py-2.5 px-3 text-right">Acerto</th>
                    <th className="py-2.5 px-3 text-right">Pips</th>
                    <th className="py-2.5 px-4 text-right">P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a222d]">
                  {byPairStats.map((row) => (
                    <tr key={row.pair}>
                      <td className="py-2.5 px-4 font-semibold text-[#e5ebf3]">
                        {row.pair}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#8b9bb0]">
                        {row.trades}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#c8d3e1]">
                        {((row.wins / Math.max(1, row.trades)) * 100).toFixed(0)}%
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          row.pips >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                        }`}
                      >
                        {formatPips(row.pips)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-semibold ${
                          row.net >= 0 ? 'text-[#22c55e]' : 'text-[#ef4444]'
                        }`}
                      >
                        {formatCurrency(row.net, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="xl:col-span-7 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-4 py-3 border-b border-[#202a38]">
            <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
              Diário de Execução ({eventLogs.length})
            </h3>
          </div>
          {eventLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8b9bb0]">
              Nenhum evento registrado ainda.
            </div>
          ) : (
            <div className="divide-y divide-[#1a222d] max-h-80 overflow-y-auto">
              {eventLogs.map((ev) => (
                <div
                  key={ev.id}
                  className="px-4 py-2.5 flex items-start justify-between gap-4 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-medium ${
                          ev.level === 'trade'
                            ? 'text-[#60a5fa]'
                            : ev.level === 'risk'
                            ? 'text-[#f87171]'
                            : ev.level === 'warning'
                            ? 'text-[#f59e0b]'
                            : 'text-[#8b9bb0]'
                        }`}
                      >
                        {ev.level === 'trade'
                          ? 'Execução'
                          : ev.level === 'risk'
                          ? 'Risco'
                          : ev.level === 'warning'
                          ? 'Alerta'
                          : 'Info'}
                      </span>
                      {ev.pair && (
                        <span className="font-mono text-[#e5ebf3]">{ev.pair}</span>
                      )}
                      {ev.strategyName && (
                        <span className="text-[#73849b]">· {ev.strategyName}</span>
                      )}
                    </div>
                    <p className="text-[#c8d3e1]">{ev.message}</p>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#73849b] whitespace-nowrap shrink-0">
                    {formatDateTime(ev.time)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
