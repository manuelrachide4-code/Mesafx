import { FormEvent, useState } from 'react';
import { Check, Plus, RotateCcw, Save, X } from 'lucide-react';
import {
  ALL_INDICATORS,
  DEFAULT_USER_PREFERENCES,
  getPairSpec,
  PAIR_CATALOG_GROUPS,
} from '../engine/constants';
import {
  IndicatorConfig,
  IndicatorKey,
  SignalMode,
  UserPreferencesDoc,
} from '../types/forex';

interface CustomizeViewProps {
  preferences: UserPreferencesDoc;
  onSavePreferences: (next: UserPreferencesDoc) => Promise<void>;
}

const PAIR_FORMAT_REGEX = /^[A-Z]{3}\/[A-Z]{3}$/;

export function CustomizeView({
  preferences,
  onSavePreferences,
}: CustomizeViewProps) {
  const [pairs, setPairs] = useState<string[]>(preferences.pairs);
  const [enabledIndicators, setEnabledIndicators] = useState<IndicatorKey[]>(
    preferences.enabledIndicators
  );
  const [signalMode, setSignalMode] = useState<SignalMode>(preferences.signalMode);
  const [indicatorConfig, setIndicatorConfig] = useState<IndicatorConfig>(
    preferences.indicatorConfig
  );

  const [customPairInput, setCustomPairInput] = useState('');
  const [customPairError, setCustomPairError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const togglePair = (pair: string) => {
    setPairs((prev) => {
      if (prev.includes(pair)) {
        if (prev.length <= 1) return prev;
        return prev.filter((p) => p !== pair);
      }
      if (prev.length >= 20) return prev;
      return [...prev, pair];
    });
    setSavedNotice(false);
  };

  const handleAddCustomPair = (e: FormEvent) => {
    e.preventDefault();
    setCustomPairError(null);
    const cleaned = customPairInput.trim().toUpperCase().replace(/\s+/g, '');
    const normalized =
      cleaned.length === 6 && !cleaned.includes('/')
        ? `${cleaned.slice(0, 3)}/${cleaned.slice(3, 6)}`
        : cleaned;

    if (!PAIR_FORMAT_REGEX.test(normalized)) {
      setCustomPairError('Formato inválido. Use AAA/BBB (ex.: GBP/MZN, CHF/JPY).');
      return;
    }
    const [b, q] = normalized.split('/');
    if (b === q) {
      setCustomPairError('As duas moedas precisam de ser diferentes.');
      return;
    }
    if (pairs.includes(normalized)) {
      setCustomPairError(`${normalized} já está na sua lista ativa.`);
      return;
    }
    if (pairs.length >= 20) {
      setCustomPairError('Limite máximo de 20 pares simultâneos.');
      return;
    }
    setPairs((prev) => [...prev, normalized]);
    setCustomPairInput('');
    setSavedNotice(false);
  };

  const toggleIndicator = (key: IndicatorKey) => {
    setEnabledIndicators((prev) => {
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
    setSavedNotice(false);
  };

  const updateNum = (field: keyof IndicatorConfig, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    setIndicatorConfig((prev) => ({ ...prev, [field]: val }));
    setSavedNotice(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSavePreferences({
        pairs,
        enabledIndicators,
        signalMode,
        indicatorConfig,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setPairs([...DEFAULT_USER_PREFERENCES.pairs]);
    setEnabledIndicators([...DEFAULT_USER_PREFERENCES.enabledIndicators]);
    setSignalMode(DEFAULT_USER_PREFERENCES.signalMode);
    setIndicatorConfig({ ...DEFAULT_USER_PREFERENCES.indicatorConfig });
    setSavedNotice(false);
  };

  return (
    <div className="space-y-6">
      {/* Action Header Bar */}
      <section className="bg-[#11161e] border border-[#202a38] rounded-md px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
            Moedas e Indicadores das Operações
          </h2>
          <p className="text-xs text-[#8b9bb0] mt-0.5">
            {pairs.length}/20 pares ativos · {enabledIndicators.length}/6 indicadores ligados
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#c8d3e1] bg-[#161d27] border border-[#293546] rounded-md hover:bg-[#1e2736] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Padrão</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
          >
            {savedNotice ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Guardado</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'A guardar...' : 'Guardar e Atualizar'}</span>
              </>
            )}
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Currency Pairs Section */}
        <section className="xl:col-span-7 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
                Pares de Moedas & Ativos
              </h3>
              <span className="font-mono text-xs tabular-nums text-[#8b9bb0]">
                {pairs.length} selecionados
              </span>
            </div>

            {/* Active Pairs Strip */}
            <div className="flex flex-wrap gap-1.5">
              {pairs.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => togglePair(p)}
                  title={pairs.length > 1 ? `Remover ${p}` : 'Mínimo 1 par'}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono bg-[#17253a] border border-[#334866] text-[#e5ebf3] rounded hover:border-[#ef4444] cursor-pointer whitespace-nowrap"
                >
                  <span>{p}</span>
                  {pairs.length > 1 && <X className="w-3 h-3 text-[#8b9bb0]" />}
                </button>
              ))}
            </div>

            {/* Add Custom Pair Form */}
            <form onSubmit={handleAddCustomPair} className="flex flex-wrap sm:flex-nowrap gap-2 pt-1">
              <input
                type="text"
                maxLength={7}
                value={customPairInput}
                onChange={(e) => {
                  setCustomPairInput(e.target.value.toUpperCase());
                  setCustomPairError(null);
                }}
                placeholder="Adicionar outro par (ex.: GBP/MZN, CHF/JPY)"
                className="flex-1 min-w-[200px] h-9 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-xs text-[#e5ebf3] placeholder:font-sans placeholder:text-[#64748b]"
              />
              <button
                type="submit"
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#e5ebf3] bg-[#161d27] border border-[#293546] hover:border-[#3b82f6] rounded-md cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar</span>
              </button>
            </form>
            {customPairError && (
              <p className="text-xs text-[#f87171]">{customPairError}</p>
            )}
          </div>

          <div className="p-5 space-y-5">
            {PAIR_CATALOG_GROUPS.map((group) => (
              <div key={group.label} className="space-y-2.5">
                <h4 className="text-xs font-medium text-[#8b9bb0]">{group.label}</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {group.pairs.map((pair) => {
                    const active = pairs.includes(pair);
                    const spec = getPairSpec(pair);
                    return (
                      <button
                        key={pair}
                        type="button"
                        onClick={() => togglePair(pair)}
                        className={`text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#17253a] border-[#3b82f6] text-[#e5ebf3]'
                            : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:border-[#2f3f56] hover:text-[#e5ebf3]'
                        }`}
                      >
                        <div className="font-mono text-xs font-semibold">{pair}</div>
                        <div className="text-[11px] text-[#7c8da4] truncate mt-0.5">
                          {spec.label}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Indicators & Bot Profile Section */}
        <section className="xl:col-span-5 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38] flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
              Indicadores & Parâmetros
            </h3>
            <span className="text-xs text-[#8b9bb0]">{enabledIndicators.length} ativos</span>
          </div>

          <div className="p-5 space-y-5">
            {/* Bot Signal Mode */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#8b9bb0]">
                Perfil do Bot
              </label>
              <div className="grid grid-cols-3 gap-1 bg-[#0b0f14] border border-[#202a38] rounded-md p-1">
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
                    onClick={() => {
                      setSignalMode(m.id);
                      setSavedNotice(false);
                    }}
                    className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      signalMode === m.id
                        ? 'bg-[#1f2b3d] text-[#e5ebf3]'
                        : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Indicator Toggles */}
            <div className="divide-y divide-[#1a222d] border-t border-b border-[#1a222d]">
              {ALL_INDICATORS.map((ind) => {
                const active = enabledIndicators.includes(ind.key);
                return (
                  <label
                    key={ind.key}
                    className="py-3 flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#e5ebf3]">{ind.label}</div>
                      <div className="text-[11px] text-[#8b9bb0] mt-0.5">{ind.description}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleIndicator(ind.key)}
                      className="mt-0.5 h-4 w-4 accent-[#3b82f6] shrink-0 cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>

            {/* Numeric Periods */}
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#8b9bb0]">Períodos e Limites</div>
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">EMA Rápida</span>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={indicatorConfig.emaFast}
                    onChange={(e) => updateNum('emaFast', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">EMA Lenta</span>
                  <input
                    type="number"
                    min={3}
                    max={100}
                    value={indicatorConfig.emaSlow}
                    onChange={(e) => updateNum('emaSlow', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">EMA Longa</span>
                  <input
                    type="number"
                    min={5}
                    max={250}
                    value={indicatorConfig.emaMacro}
                    onChange={(e) => updateNum('emaMacro', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">RSI Período</span>
                  <input
                    type="number"
                    min={3}
                    max={50}
                    value={indicatorConfig.rsiPeriod}
                    onChange={(e) => updateNum('rsiPeriod', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">RSI Compra ≤</span>
                  <input
                    type="number"
                    min={5}
                    max={49}
                    value={indicatorConfig.rsiOversold}
                    onChange={(e) => updateNum('rsiOversold', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">RSI Venda ≥</span>
                  <input
                    type="number"
                    min={51}
                    max={95}
                    value={indicatorConfig.rsiOverbought}
                    onChange={(e) => updateNum('rsiOverbought', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">MACD Rápida</span>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={indicatorConfig.macdFast}
                    onChange={(e) => updateNum('macdFast', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">MACD Lenta</span>
                  <input
                    type="number"
                    min={4}
                    max={100}
                    value={indicatorConfig.macdSlow}
                    onChange={(e) => updateNum('macdSlow', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">MACD Sinal</span>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    value={indicatorConfig.macdSignal}
                    onChange={(e) => updateNum('macdSignal', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b9bb0] block">BB Período</span>
                  <input
                    type="number"
                    min={4}
                    max={100}
                    value={indicatorConfig.bbPeriod}
                    onChange={(e) => updateNum('bbPeriod', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="text-[11px] text-[#8b9bb0] block">BB Desvio Padrão</span>
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.1}
                    value={indicatorConfig.bbStdDev}
                    onChange={(e) => updateNum('bbStdDev', e.target.value)}
                    className="w-full h-9 bg-[#0b0f14] border border-[#293546] rounded px-2.5 font-mono text-xs text-[#e5ebf3] tabular-nums"
                  />
                </label>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
