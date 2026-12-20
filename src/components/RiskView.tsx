import { useMemo, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { getPairSpec, PAIR_LIST } from '../engine/constants';
import { formatCurrency } from '../engine/format';
import {
  calculateCurrencyExposure,
  calculateLotSize,
  calculateMarginUsd,
} from '../engine/risk';
import {
  AccountState,
  Candle,
  CurrencyCode,
  OpenPosition,
  PairSymbol,
  RiskConfig,
} from '../types/forex';

interface RiskViewProps {
  activePairs?: PairSymbol[];
  risk: RiskConfig;
  onSaveRisk: (risk: RiskConfig) => void;
  account: AccountState;
  equity: number;
  openPositions: OpenPosition[];
  candlesByPair: Record<PairSymbol, Candle[]>;
  liveQuotes: Partial<Record<PairSymbol, number>>;
  onUpdateCapital: (capital: number) => void;
  onClearHistory: () => void;
}

const CURRENCIES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD'];

export function RiskView({
  activePairs = PAIR_LIST,
  risk,
  onSaveRisk,
  account,
  equity,
  openPositions,
  candlesByPair,
  liveQuotes,
  onUpdateCapital,
  onClearHistory,
}: RiskViewProps) {
  const [draft, setDraft] = useState<RiskConfig>(risk);
  const [capitalInput, setCapitalInput] = useState(String(Math.round(account.initialBalance)));
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [calcPair, setCalcPair] = useState<PairSymbol>('EUR/USD');
  const [calcBalance, setCalcBalance] = useState(String(Math.round(equity)));
  const [calcRiskPct, setCalcRiskPct] = useState(String(risk.riskPerTradePct));
  const [calcSL, setCalcSL] = useState('25');
  const [calcTP, setCalcTP] = useState('50');

  const calcPrice = useMemo(() => {
    const live = liveQuotes[calcPair];
    if (live && live > 0) return live;
    const arr = candlesByPair[calcPair] ?? [];
    return arr[arr.length - 1]?.close ?? getPairSpec(calcPair).seedPrice;
  }, [liveQuotes, candlesByPair, calcPair]);

  const calcResult = useMemo(() => {
    const bal = Math.max(0, Number(calcBalance) || 0);
    const rp = Math.max(0, Number(calcRiskPct) || 0);
    const sl = Math.max(1, Number(calcSL) || 1);
    const tp = Math.max(1, Number(calcTP) || 1);
    const sizing = calculateLotSize({
      pair: calcPair,
      price: calcPrice,
      balanceUsd: bal,
      riskPct: rp,
      stopLossPips: sl,
    });
    const margin = calculateMarginUsd(calcPair, sizing.lots, calcPrice, draft.leverage);
    const rewardUsd = Number((sizing.pipValuePosition * tp).toFixed(2));
    const rr = tp / sl;
    return { ...sizing, margin, rewardUsd, rr };
  }, [calcPair, calcBalance, calcRiskPct, calcSL, calcTP, calcPrice, draft.leverage]);

  const exposure = useMemo(
    () => calculateCurrencyExposure(openPositions),
    [openPositions]
  );
  const maxAbsExp = Math.max(
    1,
    ...CURRENCIES.map((c) => Math.abs(exposure[c]))
  );

  const handleSave = () => {
    onSaveRisk(draft);
    const parsedCap = Number(capitalInput);
    if (Number.isFinite(parsedCap) && parsedCap >= 100 && parsedCap !== account.initialBalance) {
      onUpdateCapital(parsedCap);
      setCalcBalance(String(Math.round(parsedCap)));
    }
    setSavedMsg('Regras salvas.');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38] flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Regras de Risco
            </h2>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Salvar</span>
            </button>
          </div>

          <div className="p-5 space-y-5">
            {savedMsg && (
              <div
                role="status"
                className="px-3.5 py-2 bg-[#11241a] border border-[#166534] rounded-md text-xs text-[#4ade80]"
              >
                {savedMsg}
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="rk-cap" className="block text-xs text-[#8b9bb0] mb-1">
                  Capital base (USD)
                </label>
                <input
                  id="rk-cap"
                  type="number"
                  step="100"
                  min="100"
                  value={capitalInput}
                  onChange={(e) => setCapitalInput(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-trade" className="block text-xs text-[#8b9bb0] mb-1">
                  Risco / op. (%)
                </label>
                <input
                  id="rk-trade"
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="5"
                  value={draft.riskPerTradePct}
                  onChange={(e) =>
                    setDraft({ ...draft, riskPerTradePct: Number(e.target.value) || 0.5 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-daily" className="block text-xs text-[#8b9bb0] mb-1">
                  Perda máx. dia (%)
                </label>
                <input
                  id="rk-daily"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="20"
                  value={draft.maxDailyLossPct}
                  onChange={(e) =>
                    setDraft({ ...draft, maxDailyLossPct: Number(e.target.value) || 3 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-dd" className="block text-xs text-[#8b9bb0] mb-1">
                  Drawdown máx. (%)
                </label>
                <input
                  id="rk-dd"
                  type="number"
                  step="0.5"
                  min="2"
                  max="40"
                  value={draft.maxDrawdownPct}
                  onChange={(e) =>
                    setDraft({ ...draft, maxDrawdownPct: Number(e.target.value) || 10 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-maxpos" className="block text-xs text-[#8b9bb0] mb-1">
                  Máx. posições
                </label>
                <input
                  id="rk-maxpos"
                  type="number"
                  min="1"
                  max="15"
                  value={draft.maxOpenPositions}
                  onChange={(e) =>
                    setDraft({ ...draft, maxOpenPositions: Number(e.target.value) || 5 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-cur" className="block text-xs text-[#8b9bb0] mb-1">
                  Máx. por moeda
                </label>
                <input
                  id="rk-cur"
                  type="number"
                  min="1"
                  max="8"
                  value={draft.maxPositionsPerCurrency}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxPositionsPerCurrency: Number(e.target.value) || 2,
                    })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-spread" className="block text-xs text-[#8b9bb0] mb-1">
                  Spread máx. (p)
                </label>
                <input
                  id="rk-spread"
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="10"
                  value={draft.maxSpreadPips}
                  onChange={(e) =>
                    setDraft({ ...draft, maxSpreadPips: Number(e.target.value) || 2.5 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="rk-lev" className="block text-xs text-[#8b9bb0] mb-1">
                  Alavancagem
                </label>
                <select
                  id="rk-lev"
                  value={draft.leverage}
                  onChange={(e) => setDraft({ ...draft, leverage: Number(e.target.value) })}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono text-[#e5ebf3]"
                >
                  <option value={30}>1:30</option>
                  <option value={50}>1:50</option>
                  <option value={100}>1:100</option>
                  <option value={200}>1:200</option>
                  <option value={500}>1:500</option>
                </select>
              </div>

              <div>
                <label htmlFor="rk-be-r" className="block text-xs text-[#8b9bb0] mb-1">
                  Break-Even (R)
                </label>
                <input
                  id="rk-be-r"
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="4"
                  value={draft.autoBreakEvenR}
                  onChange={(e) =>
                    setDraft({ ...draft, autoBreakEvenR: Number(e.target.value) || 1 })
                  }
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[#202a38]">
              <label className="flex items-center gap-2.5 text-sm text-[#e5ebf3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.autoBreakEvenEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, autoBreakEvenEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3b82f6] rounded"
                />
                <span>Break-Even automático</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-[#e5ebf3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.trailingStopEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, trailingStopEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3b82f6] rounded"
                />
                <span>Trailing Stop ATR ({draft.trailingStopAtrMult.toFixed(1)}x)</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-[#e5ebf3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.closeOnOppositeSignal}
                  onChange={(e) =>
                    setDraft({ ...draft, closeOnOppositeSignal: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#3b82f6] rounded"
                />
                <span>Fechar em sinal oposto</span>
              </label>
            </div>

            <div className="pt-4 border-t border-[#202a38] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#8b9bb0]">
                Capital:{' '}
                <span className="font-mono text-[#c8d3e1]">
                  {formatCurrency(account.initialBalance)}
                </span>
              </div>
              {confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearHistory();
                      setConfirmClear(false);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#dc2626] rounded cursor-pointer"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1.5 text-xs text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f87171] hover:text-[#fca5a5] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpar Histórico</span>
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="xl:col-span-5 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38]">
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Calculadora de Lote
            </h2>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="calc-pair" className="block text-xs text-[#8b9bb0] mb-1">
                  Par
                </label>
                <select
                  id="calc-pair"
                  value={calcPair}
                  onChange={(e) => setCalcPair(e.target.value as PairSymbol)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono text-[#e5ebf3]"
                >
                  {activePairs.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="calc-bal" className="block text-xs text-[#8b9bb0] mb-1">
                  Saldo (USD)
                </label>
                <input
                  id="calc-bal"
                  type="number"
                  value={calcBalance}
                  onChange={(e) => setCalcBalance(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
              <div>
                <label htmlFor="calc-risk" className="block text-xs text-[#8b9bb0] mb-1">
                  Risco (%)
                </label>
                <input
                  id="calc-risk"
                  type="number"
                  step="0.1"
                  value={calcRiskPct}
                  onChange={(e) => setCalcRiskPct(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
              <div>
                <label htmlFor="calc-sl" className="block text-xs text-[#8b9bb0] mb-1">
                  SL (pips)
                </label>
                <input
                  id="calc-sl"
                  type="number"
                  value={calcSL}
                  onChange={(e) => setCalcSL(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="calc-tp" className="block text-xs text-[#8b9bb0] mb-1">
                TP (pips)
              </label>
              <input
                id="calc-tp"
                type="number"
                value={calcTP}
                onChange={(e) => setCalcTP(e.target.value)}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
              />
            </div>

            <div className="pt-4 border-t border-[#202a38] space-y-3 text-xs">
              <div className="flex items-baseline justify-between">
                <span className="text-[#8b9bb0]">Lote</span>
                <span
                  data-testid="calc-lots-output"
                  className="font-mono text-2xl font-semibold tabular-nums text-[#3b82f6]"
                >
                  {calcResult.lots.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="font-sans text-[#8b9bb0]">Risco</span>
                <span className="text-[#ef4444]">
                  -{formatCurrency(calcResult.riskUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="font-sans text-[#8b9bb0]">Retorno ({calcResult.rr.toFixed(2)}R)</span>
                <span className="text-[#22c55e]">
                  +{formatCurrency(calcResult.rewardUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="font-sans text-[#8b9bb0]">Pip (posição)</span>
                <span className="text-[#e5ebf3]">
                  {formatCurrency(calcResult.pipValuePosition)}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="font-sans text-[#8b9bb0]">Margem (1:{draft.leverage})</span>
                <span className="text-[#e5ebf3]">
                  {formatCurrency(calcResult.margin)}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="bg-[#11161e] border border-[#202a38] rounded-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-[#e5ebf3]">
            Exposição por Moeda
          </h2>
          <span className="text-xs font-mono tabular-nums text-[#8b9bb0]">
            {openPositions.length} abertas
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {CURRENCIES.map((cur) => {
            const val = exposure[cur];
            const pct = Math.min(100, (Math.abs(val) / maxAbsExp) * 100);
            return (
              <div key={cur} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="font-semibold text-[#e5ebf3]">{cur}</span>
                  <span
                    className={
                      val > 0
                        ? 'text-[#22c55e]'
                        : val < 0
                        ? 'text-[#ef4444]'
                        : 'text-[#8b9bb0]'
                    }
                  >
                    {val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2)} lotes
                  </span>
                </div>
                <div className="h-1.5 bg-[#1a222d] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      val > 0
                        ? 'bg-[#22c55e]'
                        : val < 0
                        ? 'bg-[#ef4444]'
                        : 'bg-transparent'
                    }`}
                    style={{ width: `${val === 0 ? 0 : Math.max(8, pct)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
