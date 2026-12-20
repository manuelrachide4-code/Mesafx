import { useEffect, useState } from 'react';
import { Copy, Play, Plus, Save, Trash2 } from 'lucide-react';
import {
  ALL_SESSIONS,
  PAIR_LIST,
  STRATEGY_ARCHETYPE_LABELS,
  TIMEFRAMES,
} from '../engine/constants';
import {
  PairSymbol,
  StrategyArchetype,
  StrategyConfig,
  StrategyParams,
  Timeframe,
  TradingSession,
} from '../types/forex';

interface StrategiesViewProps {
  activePairs?: PairSymbol[];
  strategies: StrategyConfig[];
  onSaveStrategy: (strategy: StrategyConfig) => void;
  onCreateStrategy: () => string;
  onDuplicateStrategy: (id: string) => string;
  onDeleteStrategy: (id: string) => void;
  onRunBacktestFor: (id: string) => void;
}

export function StrategiesView({
  activePairs = PAIR_LIST,
  strategies,
  onSaveStrategy,
  onCreateStrategy,
  onDuplicateStrategy,
  onDeleteStrategy,
  onRunBacktestFor,
}: StrategiesViewProps) {
  const [selectedId, setSelectedId] = useState<string>(strategies[0]?.id ?? '');
  const [draft, setDraft] = useState<StrategyConfig | null>(
    strategies[0] ?? null
  );
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const found = strategies.find((s) => s.id === selectedId) ?? strategies[0];
    if (found) {
      setSelectedId(found.id);
      setDraft(structuredClone(found));
    }
    setConfirmDelete(false);
  }, [selectedId, strategies]);

  const updateParam = <K extends keyof StrategyParams>(
    key: K,
    val: StrategyParams[K]
  ) => {
    setDraft((prev) =>
      prev ? { ...prev, params: { ...prev.params, [key]: val } } : prev
    );
    setSavedBanner(null);
  };

  const togglePair = (pair: PairSymbol) => {
    if (!draft) return;
    const exists = draft.pairs.includes(pair);
    const nextPairs = exists
      ? draft.pairs.filter((p) => p !== pair)
      : [...draft.pairs, pair];
    if (nextPairs.length === 0) return;
    setDraft({ ...draft, pairs: nextPairs });
    setSavedBanner(null);
  };

  const toggleSession = (session: TradingSession) => {
    if (!draft) return;
    const exists = draft.params.sessions.includes(session);
    const nextSessions = exists
      ? draft.params.sessions.filter((s) => s !== session)
      : [...draft.params.sessions, session];
    if (nextSessions.length === 0) return;
    updateParam('sessions', nextSessions);
  };

  const handleSave = () => {
    if (!draft || !draft.name.trim()) return;
    onSaveStrategy({
      ...draft,
      name: draft.name.trim(),
      updatedAt: Date.now(),
    });
    setSavedBanner('Estratégia salva.');
    setTimeout(() => setSavedBanner(null), 3000);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Strategy Library */}
      <aside className="xl:col-span-4 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[#202a38] flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-[#e5ebf3]">
            Biblioteca ({strategies.length})
          </h2>
          <button
            type="button"
            onClick={() => {
              const id = onCreateStrategy();
              setSelectedId(id);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova Estratégia</span>
          </button>
        </div>

        <div className="divide-y divide-[#1a222d]">
          {strategies.map((s) => {
            const active = s.id === selectedId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                  active ? 'bg-[#172130]' : 'hover:bg-[#161d27]/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#e5ebf3] truncate">
                    {s.name}
                  </span>
                  <span
                    className={`text-[11px] font-medium shrink-0 ${
                      s.enabled ? 'text-[#22c55e]' : 'text-[#8b9bb0]'
                    }`}
                  >
                    {s.enabled ? 'Ativa' : 'Pausada'}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#8b9bb0] flex items-center gap-2 truncate">
                  <span>{STRATEGY_ARCHETYPE_LABELS[s.archetype]}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{s.timeframe}</span>
                  <span aria-hidden="true">·</span>
                  <span>{s.pairs.length} pares</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right: Strategy Parameter Editor */}
      {draft && (
        <section className="xl:col-span-8 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38] flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Regras
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onRunBacktestFor(draft.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e5ebf3] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1d2735] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Backtest</span>
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Salvar</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-6">
            {savedBanner && (
              <div
                role="status"
                className="px-3.5 py-2 bg-[#11241a] border border-[#166534] rounded-md text-xs text-[#4ade80]"
              >
                {savedBanner}
              </div>
            )}

            {/* Core Identity & Activation */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="strat-name" className="block text-xs text-[#8b9bb0] mb-1.5">
                  Nome da estratégia
                </label>
                <input
                  id="strat-name"
                  type="text"
                  value={draft.name}
                  onChange={(e) => {
                    setDraft({ ...draft, name: e.target.value });
                    setSavedBanner(null);
                  }}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm text-[#e5ebf3] focus:outline-none focus:ring-1 focus:ring-[#3b82f6]"
                />
              </div>

              <div>
                <label htmlFor="strat-archetype" className="block text-xs text-[#8b9bb0] mb-1.5">
                  Lógica de sinal
                </label>
                <select
                  id="strat-archetype"
                  value={draft.archetype}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      archetype: e.target.value as StrategyArchetype,
                    });
                    setSavedBanner(null);
                  }}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm text-[#e5ebf3] focus:outline-none focus:ring-1 focus:ring-[#3b82f6]"
                >
                  {(Object.keys(STRATEGY_ARCHETYPE_LABELS) as StrategyArchetype[]).map(
                    (k) => (
                      <option key={k} value={k}>
                        {STRATEGY_ARCHETYPE_LABELS[k]}
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="strat-desc" className="block text-xs text-[#8b9bb0] mb-1.5">
                Descrição operacional
              </label>
              <textarea
                id="strat-desc"
                rows={2}
                value={draft.description}
                onChange={(e) => {
                  setDraft({ ...draft, description: e.target.value });
                  setSavedBanner(null);
                }}
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm text-[#e5ebf3] focus:outline-none focus:ring-1 focus:ring-[#3b82f6]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-[#202a38]">
              <div>
                <label htmlFor="strat-tf" className="block text-xs text-[#8b9bb0] mb-1.5">
                  Timeframe padrão
                </label>
                <select
                  id="strat-tf"
                  value={draft.timeframe}
                  onChange={(e) => {
                    setDraft({ ...draft, timeframe: e.target.value as Timeframe });
                    setSavedBanner(null);
                  }}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono text-[#e5ebf3]"
                >
                  {TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>
                      {tf}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="strat-risk-mult" className="block text-xs text-[#8b9bb0] mb-1.5">
                  Multiplicador de risco (x)
                </label>
                <input
                  id="strat-risk-mult"
                  type="number"
                  step="0.1"
                  min="0.2"
                  max="2.5"
                  value={draft.riskMultiplier}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      riskMultiplier: Math.max(0.2, Math.min(2.5, Number(e.target.value) || 1)),
                    });
                    setSavedBanner(null);
                  }}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#e5ebf3]"
                />
              </div>

              <div className="flex items-end pb-1.5">
                <label className="inline-flex items-center gap-2.5 text-sm text-[#e5ebf3] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => {
                      setDraft({ ...draft, enabled: e.target.checked });
                      setSavedBanner(null);
                    }}
                    className="w-4 h-4 accent-[#3b82f6] rounded"
                  />
                  <span>Ativa</span>
                </label>
              </div>
            </div>

            {/* Pairs Universe */}
            <div className="pt-2 border-t border-[#202a38]">
              <div className="text-xs text-[#8b9bb0] mb-2.5">
                Pares operados pela estratégia
              </div>
              <div className="flex flex-wrap gap-2">
                {activePairs.map((pair) => {
                  const selected = draft.pairs.includes(pair);
                  return (
                    <button
                      key={pair}
                      type="button"
                      onClick={() => togglePair(pair)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#17253a] border-[#3b82f6] text-[#e5ebf3]'
                          : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
                      }`}
                    >
                      {pair}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sessions */}
            <div className="pt-2 border-t border-[#202a38]">
              <div className="text-xs text-[#8b9bb0] mb-2.5">
                Janelas de sessão permitidas (UTC)
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_SESSIONS.map((session) => {
                  const selected = draft.params.sessions.includes(session);
                  return (
                    <button
                      key={session}
                      type="button"
                      onClick={() => toggleSession(session)}
                      className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#17253a] border-[#3b82f6] text-[#e5ebf3]'
                          : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
                      }`}
                    >
                      {session}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Numeric Indicator Parameters */}
            <div className="pt-2 border-t border-[#202a38] space-y-4">
              <div className="text-xs font-medium text-[#c8d3e1]">
                Parâmetros dos indicadores e saída
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div>
                  <label htmlFor="p-emaf" className="block text-[11px] text-[#8b9bb0] mb-1">
                    EMA Rápida
                  </label>
                  <input
                    id="p-emaf"
                    type="number"
                    min="2"
                    max="100"
                    value={draft.params.emaFast}
                    onChange={(e) => updateParam('emaFast', Number(e.target.value) || 9)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-emas" className="block text-[11px] text-[#8b9bb0] mb-1">
                    EMA Lenta
                  </label>
                  <input
                    id="p-emas"
                    type="number"
                    min="5"
                    max="200"
                    value={draft.params.emaSlow}
                    onChange={(e) => updateParam('emaSlow', Number(e.target.value) || 21)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-emafilt" className="block text-[11px] text-[#8b9bb0] mb-1">
                    EMA Filtro
                  </label>
                  <input
                    id="p-emafilt"
                    type="number"
                    min="10"
                    max="300"
                    value={draft.params.emaFilter}
                    onChange={(e) => updateParam('emaFilter', Number(e.target.value) || 50)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-adxmin" className="block text-[11px] text-[#8b9bb0] mb-1">
                    ADX Mínimo
                  </label>
                  <input
                    id="p-adxmin"
                    type="number"
                    min="5"
                    max="60"
                    value={draft.params.adxMin}
                    onChange={(e) => updateParam('adxMin', Number(e.target.value) || 18)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>

                <div>
                  <label htmlFor="p-rsios" className="block text-[11px] text-[#8b9bb0] mb-1">
                    RSI Sobrevenda
                  </label>
                  <input
                    id="p-rsios"
                    type="number"
                    min="10"
                    max="50"
                    value={draft.params.rsiOversold}
                    onChange={(e) => updateParam('rsiOversold', Number(e.target.value) || 30)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-rsiob" className="block text-[11px] text-[#8b9bb0] mb-1">
                    RSI Sobrecompra
                  </label>
                  <input
                    id="p-rsiob"
                    type="number"
                    min="50"
                    max="90"
                    value={draft.params.rsiOverbought}
                    onChange={(e) => updateParam('rsiOverbought', Number(e.target.value) || 70)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-atrsl" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Stop Loss (x ATR)
                  </label>
                  <input
                    id="p-atrsl"
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="6"
                    value={draft.params.atrStopMult}
                    onChange={(e) => updateParam('atrStopMult', Number(e.target.value) || 1.6)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-atrtp" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Take Profit (x ATR)
                  </label>
                  <input
                    id="p-atrtp"
                    type="number"
                    step="0.1"
                    min="0.8"
                    max="10"
                    value={draft.params.atrTakeMult}
                    onChange={(e) => updateParam('atrTakeMult', Number(e.target.value) || 3.0)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>

                <div>
                  <label htmlFor="p-bbp" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Bollinger Período
                  </label>
                  <input
                    id="p-bbp"
                    type="number"
                    min="10"
                    max="50"
                    value={draft.params.bbPeriod}
                    onChange={(e) => updateParam('bbPeriod', Number(e.target.value) || 20)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-bbsd" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Bollinger Desvio
                  </label>
                  <input
                    id="p-bbsd"
                    type="number"
                    step="0.1"
                    min="1"
                    max="4"
                    value={draft.params.bbStdDev}
                    onChange={(e) => updateParam('bbStdDev', Number(e.target.value) || 2.0)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-bo" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Canal Rompimento
                  </label>
                  <input
                    id="p-bo"
                    type="number"
                    min="8"
                    max="80"
                    value={draft.params.breakoutLookback}
                    onChange={(e) => updateParam('breakoutLookback', Number(e.target.value) || 20)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
                <div>
                  <label htmlFor="p-spread" className="block text-[11px] text-[#8b9bb0] mb-1">
                    Spread Máx. (pips)
                  </label>
                  <input
                    id="p-spread"
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="10"
                    value={draft.params.maxSpreadPips}
                    onChange={(e) => updateParam('maxSpreadPips', Number(e.target.value) || 2.5)}
                    className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e5ebf3]"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2.5 text-xs text-[#c8d3e1] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={draft.params.useTrendFilter}
                  onChange={(e) => updateParam('useTrendFilter', e.target.checked)}
                  className="w-4 h-4 accent-[#3b82f6] rounded"
                />
                <span>Exigir preço a favor da EMA Filtro</span>
              </label>
            </div>

            {/* Secondary Actions */}
            <div className="pt-4 border-t border-[#202a38] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  const newId = onDuplicateStrategy(draft.id);
                  setSelectedId(newId);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicar estratégia</span>
              </button>

              {strategies.length > 1 && (
                <div className="flex items-center gap-2">
                  {confirmDelete ? (
                    <>
                      <span className="text-xs text-[#f87171]">Confirmar exclusão?</span>
                      <button
                        type="button"
                        onClick={() => onDeleteStrategy(draft.id)}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-[#dc2626] rounded hover:bg-[#b91c1c] cursor-pointer"
                      >
                        Excluir
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2.5 py-1 text-xs text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f87171] hover:text-[#fca5a5] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
