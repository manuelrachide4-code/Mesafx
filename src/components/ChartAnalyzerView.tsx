import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  Check,
  Copy,
  Minus,
  Trash2,
  Upload,
} from 'lucide-react';
import { PAIR_LIST, TIMEFRAMES } from '../engine/constants';

export interface ChartAIAnalysis {
  action: 'COMPRA' | 'VENDA' | 'AGUARDAR';
  confidence: 'Alta' | 'Média' | 'Baixa';
  trend: string;
  pairDetected: string;
  timeframeDetected: string;
  entryZone: string;
  stopLoss: string;
  takeProfit1: string;
  takeProfit2: string;
  patterns: string[];
  summary: string;
  riskNote: string;
}

interface SavedAnalysis {
  id: string;
  analyzedAt: number;
  previewUrl: string;
  analysis: ChartAIAnalysis;
}

const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function formatAnalysisText(a: ChartAIAnalysis): string {
  return [
    `MesaFX IA · ${a.action} (${a.confidence})`,
    `Par: ${a.pairDetected} · ${a.timeframeDetected} · Tendência: ${a.trend}`,
    `Entrada: ${a.entryZone}`,
    `SL: ${a.stopLoss}`,
    `TP1: ${a.takeProfit1} · TP2: ${a.takeProfit2}`,
    `Resumo: ${a.summary}`,
    a.patterns.length ? `Padrões: ${a.patterns.join(', ')}` : '',
    a.riskNote ? `Invalidação: ${a.riskNote}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function ChartAnalyzerView() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('image/png');
  const [pairHint, setPairHint] = useState('');
  const [tfHint, setTfHint] = useState('');
  const [notes, setNotes] = useState('');
  const [dragging, setDragging] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChartAIAnalysis | null>(null);
  const [history, setHistory] = useState<SavedAnalysis[]>([]);
  const [copied, setCopied] = useState(false);

  const handleFile = useCallback((file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Use imagem PNG, JPG ou WebP.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Imagem máxima: 6 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setError('Não foi possível ler a imagem.');
        return;
      }
      setPreviewUrl(dataUrl);
      setImageBase64(dataUrl);
      setMimeType(file.type);
      setResult(null);
    };
    reader.onerror = () => setError('Erro ao carregar arquivo.');
    reader.readAsDataURL(file);
  }, []);

  // Support instant Ctrl+V screenshot paste
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            handleFile(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFile]);

  const handleAnalyze = async () => {
    if (!imageBase64) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/ai/analyze-chart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          pair: pairHint,
          timeframe: tfHint,
          notes,
        }),
      });
      const data = (await resp.json()) as {
        analysis?: ChartAIAnalysis;
        analyzedAt?: number;
        error?: string;
      };
      if (!resp.ok || !data.analysis) {
        setError(data.error ?? 'Falha ao analisar gráfico.');
        return;
      }
      setResult(data.analysis);
      if (previewUrl) {
        setHistory((prev) => [
          {
            id: `ai-${Date.now()}`,
            analyzedAt: data.analyzedAt ?? Date.now(),
            previewUrl,
            analysis: data.analysis!,
          },
          ...prev.slice(0, 5),
        ]);
      }
    } catch {
      setError('Sem ligação ao servidor.');
    } finally {
      setLoading(false);
    }
  };

  const handleClearImage = () => {
    setPreviewUrl(null);
    setImageBase64(null);
    setResult(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(formatAnalysisText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const isBuy = result?.action === 'COMPRA';
  const isSell = result?.action === 'VENDA';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Upload & Input Panel */}
        <section className="xl:col-span-6 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-[#202a38] flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Foto do Gráfico
            </h2>
            {previewUrl && (
              <button
                type="button"
                onClick={handleClearImage}
                className="inline-flex items-center gap-1.5 text-xs text-[#8b9bb0] hover:text-[#f87171] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar</span>
              </button>
            )}
          </div>

          <div className="p-5 space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />

            {!previewUrl ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFile(e.dataTransfer.files?.[0]);
                }}
                className={`w-full min-h-[240px] border border-dashed rounded-md p-6 flex flex-col items-center justify-center gap-3 transition-colors cursor-pointer ${
                  dragging
                    ? 'border-[#3b82f6] bg-[#162336]'
                    : 'border-[#2f3e54] bg-[#0b0f14] hover:border-[#3b82f6]'
                }`}
              >
                <Upload className="w-7 h-7 text-[#60a5fa]" />
                <div className="text-sm font-medium text-[#e5ebf3]">
                  Enviar ou colar print (Ctrl+V)
                </div>
                <div className="text-xs text-[#8b9bb0]">
                  PNG, JPG ou WebP · máx. 6 MB
                </div>
              </button>
            ) : (
              <div className="bg-[#0b0f14] border border-[#202a38] rounded-md overflow-hidden">
                <img
                  src={previewUrl}
                  alt="Pré-visualização do gráfico"
                  className="w-full max-h-[340px] object-contain"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ai-pair" className="block text-[11px] text-[#8b9bb0] mb-1">
                  Par (opcional)
                </label>
                <select
                  id="ai-pair"
                  value={pairHint}
                  onChange={(e) => setPairHint(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#e5ebf3]"
                >
                  <option value="">Detectar</option>
                  {PAIR_LIST.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  <option value="USD/MZN">USD/MZN</option>
                  <option value="GBP/JPY">GBP/JPY</option>
                  <option value="USD/ZAR">USD/ZAR</option>
                  <option value="XAU/USD">XAU/USD</option>
                  <option value="BTC/USD">BTC/USD</option>
                </select>
              </div>
              <div>
                <label htmlFor="ai-tf" className="block text-[11px] text-[#8b9bb0] mb-1">
                  Timeframe (opcional)
                </label>
                <select
                  id="ai-tf"
                  value={tfHint}
                  onChange={(e) => setTfHint(e.target.value)}
                  className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#e5ebf3]"
                >
                  <option value="">Detectar</option>
                  {TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>
                      {tf}
                    </option>
                  ))}
                  <option value="M1">M1</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="ai-notes" className="block text-[11px] text-[#8b9bb0] mb-1">
                Contexto (opcional)
              </label>
              <input
                id="ai-notes"
                type="text"
                maxLength={280}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex.: Scalp em Londres, preço em suporte"
                className="w-full bg-[#0b0f14] border border-[#293546] rounded-md px-3 py-2 text-xs text-[#e5ebf3] placeholder:text-[#66778d]"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 bg-[#2a1416] border border-[#7f1d1d] rounded-md text-xs text-[#fca5a5]"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={!imageBase64 || loading}
              onClick={() => void handleAnalyze()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#2563eb] rounded-md hover:bg-[#1d4ed8] disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>{loading ? 'A analisar gráfico...' : 'Analisar Gráfico'}</span>
            </button>
          </div>
        </section>

        {/* Verdict Panel */}
        <section className="xl:col-span-6 bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden min-h-[380px] flex flex-col">
          <div className="px-5 py-4 border-b border-[#202a38] flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#e5ebf3]">
              Resultado da IA
            </h2>
            {result && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 text-xs text-[#c8d3e1] hover:text-white cursor-pointer"
              >
                {copied ? (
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
            )}
          </div>

          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-sm text-[#8b9bb0]">
              <div className="w-6 h-6 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
              <span>A ler velas, estrutura e níveis...</span>
            </div>
          ) : !result ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-[#8b9bb0]">
              Envie ou cole a foto de um gráfico para receber COMPRA, VENDA ou AGUARDAR.
            </div>
          ) : (
            <div className="p-5 space-y-5">
              {/* Verdict Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#1a222d]">
                <div>
                  <div className="font-mono text-base font-semibold text-[#e5ebf3]">
                    {result.pairDetected}
                    {result.timeframeDetected && result.timeframeDetected !== '—' && (
                      <span className="text-[#8b9bb0] font-normal"> · {result.timeframeDetected}</span>
                    )}
                  </div>
                  <div className="text-xs text-[#8b9bb0] mt-1">
                    Tendência: <span className="text-[#e5ebf3] font-medium">{result.trend}</span> · Confiança:{' '}
                    <span className="text-[#e5ebf3] font-medium">{result.confidence}</span>
                  </div>
                </div>

                <div
                  className={`inline-flex items-center gap-1.5 font-display text-2xl font-bold ${
                    isBuy
                      ? 'text-[#22c55e]'
                      : isSell
                      ? 'text-[#ef4444]'
                      : 'text-[#c8d3e1]'
                  }`}
                >
                  {isBuy && <ArrowUpRight className="w-6 h-6" />}
                  {isSell && <ArrowDownRight className="w-6 h-6" />}
                  {!isBuy && !isSell && <Minus className="w-5 h-5" />}
                  <span>{result.action}</span>
                </div>
              </div>

              {/* Price Levels */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div className="bg-[#0b0f14] border border-[#202a38] rounded-md p-3">
                  <span className="font-sans text-[#8b9bb0] block">Entrada</span>
                  <span className="text-sm font-semibold text-[#e5ebf3] mt-1 block">
                    {result.entryZone}
                  </span>
                </div>
                <div className="bg-[#0b0f14] border border-[#202a38] rounded-md p-3">
                  <span className="font-sans text-[#8b9bb0] block">Stop Loss</span>
                  <span className="text-sm font-semibold text-[#ef4444] mt-1 block">
                    {result.stopLoss}
                  </span>
                </div>
                <div className="bg-[#0b0f14] border border-[#202a38] rounded-md p-3">
                  <span className="font-sans text-[#8b9bb0] block">TP1</span>
                  <span className="text-sm font-semibold text-[#22c55e] mt-1 block">
                    {result.takeProfit1}
                  </span>
                </div>
                <div className="bg-[#0b0f14] border border-[#202a38] rounded-md p-3">
                  <span className="font-sans text-[#8b9bb0] block">TP2</span>
                  <span className="text-sm font-semibold text-[#22c55e] mt-1 block">
                    {result.takeProfit2}
                  </span>
                </div>
              </div>

              {/* Summary */}
              <p className="text-sm text-[#e5ebf3] leading-relaxed">{result.summary}</p>

              {/* Patterns */}
              {result.patterns.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#1a222d]">
                  <div className="text-xs font-medium text-[#8b9bb0]">Sinais identificados</div>
                  <ul className="space-y-1.5 text-xs text-[#c8d3e1]">
                    {result.patterns.map((p, i) => (
                      <li key={`${p}-${i}`} className="flex items-start gap-2">
                        <span className="text-[#3b82f6] font-mono">•</span>
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Invalidation */}
              {result.riskNote && (
                <div className="pt-3 border-t border-[#1a222d] text-xs text-[#8b9bb0]">
                  <span className="text-[#f59e0b] font-medium">Invalidação: </span>
                  {result.riskNote}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Session Analysis History */}
      {history.length > 1 && (
        <section className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="px-5 py-3 border-b border-[#202a38]">
            <h3 className="font-display text-sm font-semibold text-[#e5ebf3]">
              Análises recentes ({history.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
            {history.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPreviewUrl(item.previewUrl);
                  setImageBase64(item.previewUrl);
                  setResult(item.analysis);
                }}
                className="text-left bg-[#0b0f14] border border-[#202a38] hover:border-[#3b82f6] rounded-md p-3 flex items-center gap-3 cursor-pointer"
              >
                <img
                  src={item.previewUrl}
                  alt={item.analysis.pairDetected}
                  className="w-16 h-12 object-cover rounded border border-[#202a38] shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#e5ebf3] truncate">
                      {item.analysis.pairDetected}
                    </span>
                    <span
                      className={`font-semibold shrink-0 ${
                        item.analysis.action === 'COMPRA'
                          ? 'text-[#22c55e]'
                          : item.analysis.action === 'VENDA'
                          ? 'text-[#ef4444]'
                          : 'text-[#8b9bb0]'
                      }`}
                    >
                      {item.analysis.action}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8b9bb0] truncate mt-0.5">
                    {item.analysis.summary}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
