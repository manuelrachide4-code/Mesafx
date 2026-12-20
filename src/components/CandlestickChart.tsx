import { useEffect, useMemo, useRef, useState } from 'react';
import { getPairSpec } from '../engine/constants';
import {
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
  detectSupportResistance,
} from '../engine/indicators';
import { formatPrice, formatShortDate, formatShortTime } from '../engine/format';
import {
  Candle,
  ChartMarker,
  OpenPosition,
  PairSymbol,
  Timeframe,
} from '../types/forex';

export interface ChartOverlays {
  ema: boolean;
  bollinger: boolean;
  sr: boolean;
  signals: boolean;
  oscillator: 'none' | 'rsi' | 'macd';
}

interface CandlestickChartProps {
  pair: PairSymbol;
  timeframe: Timeframe;
  candles: Candle[];
  positions: OpenPosition[];
  markers: ChartMarker[];
  overlays: ChartOverlays;
  height?: number;
}

export function CandlestickChart({
  pair,
  timeframe,
  candles,
  positions,
  markers,
  overlays,
  height = 420,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(800);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleCount = 96;
  const visibleCandles = useMemo(
    () => candles.slice(-visibleCount),
    [candles]
  );
  const startOffset = Math.max(0, candles.length - visibleCandles.length);

  const computed = useMemo(() => {
    const closes = candles.map((c) => c.close);
    const short = closes.length < 30;
    const pFast = short ? 3 : 9;
    const pSlow = short ? 7 : 21;
    const pMacro = short ? Math.min(10, Math.max(5, closes.length - 2)) : 50;
    const pRsi = short ? Math.min(7, Math.max(4, closes.length - 3)) : 14;
    const pMacd = short ? ([5, Math.min(10, Math.max(6, closes.length - 3)), 3] as const) : ([12, 26, 9] as const);
    const macdRes = calcMACD(closes, pMacd[0], pMacd[1], pMacd[2]);
    return {
      labels: {
        fast: `E${pFast}`,
        slow: `E${pSlow}`,
        rsi: `RSI (${pRsi})`,
        macd: `MACD (${pMacd[0]},${pMacd[1]},${pMacd[2]})`,
      },
      ema9: calcEMA(closes, pFast).slice(startOffset),
      ema21: calcEMA(closes, pSlow).slice(startOffset),
      ema50: calcEMA(closes, pMacro).slice(startOffset),
      bb: calcBollinger(closes, short ? 10 : 20, 2).slice(startOffset),
      rsi: calcRSI(closes, pRsi).slice(startOffset),
      macd: {
        macd: macdRes.macd.slice(startOffset),
        signal: macdRes.signal.slice(startOffset),
        histogram: macdRes.histogram.slice(startOffset),
      },
      sr: detectSupportResistance(candles, 120),
    };
  }, [candles, startOffset]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 100) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width) || 800);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || visibleCandles.length === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0f141b';
    ctx.fillRect(0, 0, width, height);

    const spec = getPairSpec(pair);
    const hasOsc = overlays.oscillator !== 'none';
    const padLeft = 10;
    const padRight = 74;
    const padTop = 18;
    const padBottom = 26;
    const oscHeight = hasOsc ? 88 : 0;
    const oscGap = hasOsc ? 14 : 0;
    const chartW = Math.max(80, width - padLeft - padRight);
    const chartH = Math.max(120, height - padTop - padBottom - oscHeight - oscGap);
    const oscTop = padTop + chartH + oscGap;

    // Determine Y range
    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (overlays.bollinger && computed.bb[i]) {
        const b = computed.bb[i];
        if (b.lower !== null && b.lower < minP) minP = b.lower;
        if (b.upper !== null && b.upper > maxP) maxP = b.upper;
      }
    }
    const pairPositions = positions.filter((p) => p.pair === pair);
    for (const pos of pairPositions) {
      if (pos.stopLoss < minP && pos.stopLoss > minP * 0.985) minP = pos.stopLoss;
      if (pos.takeProfit > maxP && pos.takeProfit < maxP * 1.015) maxP = pos.takeProfit;
    }

    const span = Math.max(spec.pipSize * 15, maxP - minP);
    const yMin = minP - span * 0.08;
    const yMax = maxP + span * 0.08;
    const yRange = Math.max(1e-8, yMax - yMin);

    const toY = (price: number) =>
      padTop + ((yMax - price) / yRange) * chartH;
    const stepX = chartW / Math.max(1, visibleCandles.length);
    const toX = (i: number) => padLeft + i * stepX + stepX / 2;
    const candleW = Math.max(2, Math.min(11, stepX * 0.66));

    // Grid lines
    ctx.strokeStyle = '#1b232e';
    ctx.lineWidth = 1;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#73849b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const priceTicks = 5;
    for (let i = 0; i <= priceTicks; i++) {
      const price = yMin + (yRange * i) / priceTicks;
      const y = Math.round(toY(price)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillText(formatPrice(pair, price), width - padRight + 8, y);
    }

    // Vertical time ticks
    const tickStride = Math.max(10, Math.floor(visibleCandles.length / 6));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < visibleCandles.length; i += tickStride) {
      const x = Math.round(toX(i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + chartH);
      ctx.stroke();
      const label =
        timeframe === 'D1'
          ? formatShortDate(visibleCandles[i].time)
          : formatShortTime(visibleCandles[i].time);
      ctx.fillText(label, x, height - 18);
    }

    // Clip main chart primitives so nothing leaks into oscillator sub-pane
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, chartW, chartH);
    ctx.clip();

    // Support / Resistance horizontal lines
    if (overlays.sr) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      for (const lv of computed.sr) {
        if (lv.price < yMin || lv.price > yMax) continue;
        const y = Math.round(toY(lv.price)) + 0.5;
        ctx.strokeStyle =
          lv.kind === 'resistance' ? 'rgba(239, 68, 68, 0.42)' : 'rgba(34, 197, 94, 0.42)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(width - padRight, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Bollinger Bands area & lines
    if (overlays.bollinger) {
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < visibleCandles.length; i++) {
        const u = computed.bb[i]?.upper;
        if (u === null || u === undefined) continue;
        if (!started) {
          ctx.moveTo(toX(i), toY(u));
          started = true;
        } else {
          ctx.lineTo(toX(i), toY(u));
        }
      }
      for (let i = visibleCandles.length - 1; i >= 0; i--) {
        const l = computed.bb[i]?.lower;
        if (l === null || l === undefined) continue;
        ctx.lineTo(toX(i), toY(l));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(59, 130, 246, 0.06)';
      ctx.fill();

      const drawBandLine = (vals: (number | null)[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        let on = false;
        for (let i = 0; i < vals.length; i++) {
          const v = vals[i];
          if (v === null) continue;
          if (!on) {
            ctx.moveTo(toX(i), toY(v));
            on = true;
          } else {
            ctx.lineTo(toX(i), toY(v));
          }
        }
        ctx.stroke();
      };
      drawBandLine(
        computed.bb.map((b) => b.upper),
        'rgba(96, 165, 250, 0.45)'
      );
      drawBandLine(
        computed.bb.map((b) => b.lower),
        'rgba(96, 165, 250, 0.45)'
      );
      ctx.restore();
    }

    // Candlesticks
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      const bull = c.close >= c.open;
      const color = bull ? '#22c55e' : '#ef4444';
      const x = toX(i);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, toY(c.high));
      ctx.lineTo(Math.round(x) + 0.5, toY(c.low));
      ctx.stroke();

      // Body
      const yOpen = toY(c.open);
      const yClose = toY(c.close);
      const top = Math.min(yOpen, yClose);
      const h = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(x - candleW / 2, top, candleW, h);
    }

    // EMA overlays
    if (overlays.ema) {
      const drawEMA = (arr: (number | null)[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        let on = false;
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v === null) continue;
          if (!on) {
            ctx.moveTo(toX(i), toY(v));
            on = true;
          } else {
            ctx.lineTo(toX(i), toY(v));
          }
        }
        ctx.stroke();
      };
      drawEMA(computed.ema9, '#60a5fa');
      drawEMA(computed.ema21, '#f59e0b');
      drawEMA(computed.ema50, '#a78bfa');
    }

    // Open position lines (entry / SL / TP) — labels anchored left to keep right price axis clean
    for (const pos of pairPositions) {
      const drawOrderLine = (price: number, color: string, tag: string, dash: number[]) => {
        if (price < yMin || price > yMax) return;
        const y = Math.round(toY(price)) + 0.5;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(width - padRight, y);
        ctx.stroke();
        ctx.restore();

        ctx.font = '600 10px "IBM Plex Mono", monospace';
        const textW = ctx.measureText(tag).width;
        const boxW = textW + 10;
        const boxY = Math.max(padTop + 2, Math.min(padTop + chartH - 18, y - 8));
        ctx.fillStyle = '#0b0f14';
        ctx.fillRect(padLeft + 4, boxY, boxW, 16);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(padLeft + 4, boxY, boxW, 16);
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, padLeft + 9, boxY + 8);
      };

      drawOrderLine(
        pos.entryPrice,
        '#60a5fa',
        `${pos.side === 'BUY' ? 'COMPRA' : 'VENDA'} ${pos.lots.toFixed(2)} @ ${formatPrice(pair, pos.entryPrice)}`,
        [3, 3]
      );
      drawOrderLine(pos.stopLoss, '#ef4444', `SL ${formatPrice(pair, pos.stopLoss)}`, [5, 3]);
      drawOrderLine(pos.takeProfit, '#22c55e', `TP ${formatPrice(pair, pos.takeProfit)}`, [5, 3]);
    }

    // Trade Entry Markers (strictly within visible price bounds)
    if (overlays.signals) {
      const timeIndex = new Map<number, number>();
      visibleCandles.forEach((c, idx) => timeIndex.set(c.time, idx));

      for (const m of markers) {
        if (m.price < yMin || m.price > yMax) continue;
        const idx = timeIndex.get(m.time);
        if (idx === undefined) continue;
        const x = toX(idx);
        const y = toY(m.price);
        ctx.fillStyle = m.side === 'BUY' ? '#22c55e' : '#ef4444';
        ctx.beginPath();
        if (m.side === 'BUY') {
          ctx.moveTo(x, y + 6);
          ctx.lineTo(x - 5, y + 14);
          ctx.lineTo(x + 5, y + 14);
        } else {
          ctx.moveTo(x, y - 6);
          ctx.lineTo(x - 5, y - 14);
          ctx.lineTo(x + 5, y - 14);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Release main chart clip
    ctx.restore();

    // Current price dashed line & label (right axis)
    const lastCandle = visibleCandles[visibleCandles.length - 1];
    if (lastCandle) {
      const y = Math.round(toY(lastCandle.close)) + 0.5;
      const isUp = lastCandle.close >= lastCandle.open;
      ctx.save();
      ctx.strokeStyle = isUp ? 'rgba(34, 197, 94, 0.5)' : 'rgba(239, 68, 68, 0.5)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = isUp ? '#16a34a' : '#dc2626';
      ctx.fillRect(width - padRight + 2, y - 9, 70, 18);
      ctx.fillStyle = '#ffffff';
      ctx.font = '500 10.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(pair, lastCandle.close), width - padRight + 6, y);
    }

    // Oscillator sub-pane (RSI or MACD)
    if (hasOsc) {
      ctx.strokeStyle = '#202a38';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, oscTop - 6);
      ctx.lineTo(width - padRight, oscTop - 6);
      ctx.stroke();

      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#8b9bb0';
      ctx.fillText(
        overlays.oscillator === 'rsi' ? computed.labels.rsi : computed.labels.macd,
        padLeft + 4,
        oscTop
      );

      if (overlays.oscillator === 'rsi') {
        const yRsi = (v: number) => oscTop + ((100 - v) / 100) * oscHeight;
        // 30 / 70 zones
        ctx.fillStyle = 'rgba(59, 130, 246, 0.05)';
        ctx.fillRect(padLeft, yRsi(70), chartW, yRsi(30) - yRsi(70));

        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = '#2b384a';
        [30, 50, 70].forEach((lvl) => {
          const y = Math.round(yRsi(lvl)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(width - padRight, y);
          ctx.stroke();
          ctx.fillStyle = '#73849b';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(lvl), width - padRight + 8, y);
        });
        ctx.restore();

        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        let started = false;
        computed.rsi.forEach((v, i) => {
          if (v === null) return;
          if (!started) {
            ctx.moveTo(toX(i), yRsi(v));
            started = true;
          } else {
            ctx.lineTo(toX(i), yRsi(v));
          }
        });
        ctx.stroke();
      } else {
        // MACD
        let maxAbs = 0.0001;
        for (let i = 0; i < visibleCandles.length; i++) {
          const h = computed.macd.histogram[i];
          const m = computed.macd.macd[i];
          const s = computed.macd.signal[i];
          if (h !== null) maxAbs = Math.max(maxAbs, Math.abs(h));
          if (m !== null) maxAbs = Math.max(maxAbs, Math.abs(m));
          if (s !== null) maxAbs = Math.max(maxAbs, Math.abs(s));
        }
        const yMacd = (v: number) =>
          oscTop + oscHeight / 2 - (v / (maxAbs * 1.15)) * (oscHeight / 2);

        const zeroY = Math.round(yMacd(0)) + 0.5;
        ctx.strokeStyle = '#2b384a';
        ctx.beginPath();
        ctx.moveTo(padLeft, zeroY);
        ctx.lineTo(width - padRight, zeroY);
        ctx.stroke();

        // Histogram bars
        for (let i = 0; i < visibleCandles.length; i++) {
          const h = computed.macd.histogram[i];
          if (h === null) continue;
          const x = toX(i);
          const y = yMacd(h);
          ctx.fillStyle = h >= 0 ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)';
          ctx.fillRect(
            x - candleW * 0.4,
            Math.min(zeroY, y),
            Math.max(1.5, candleW * 0.8),
            Math.max(1, Math.abs(y - zeroY))
          );
        }

        const drawLine = (vals: (number | null)[], color: string) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          let on = false;
          vals.forEach((v, i) => {
            if (v === null) return;
            if (!on) {
              ctx.moveTo(toX(i), yMacd(v));
              on = true;
            } else {
              ctx.lineTo(toX(i), yMacd(v));
            }
          });
          ctx.stroke();
        };
        drawLine(computed.macd.macd, '#60a5fa');
        drawLine(computed.macd.signal, '#f59e0b');
      }
    }

    // Hover crosshair
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleCandles.length) {
      const x = Math.round(toX(hoverIdx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, hasOsc ? oscTop + oscHeight : padTop + chartH);
      ctx.stroke();
      ctx.restore();
    }
  }, [width, height, visibleCandles, pair, timeframe, computed, overlays, positions, markers, hoverIdx]);

  const activeIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleCandles.length
      ? hoverIdx
      : visibleCandles.length - 1;
  const activeCandle = visibleCandles[activeIdx];
  const activeRsi = computed.rsi[activeIdx];
  const activeEma9 = computed.ema9[activeIdx];
  const activeEma21 = computed.ema21[activeIdx];

  return (
    <div ref={containerRef} className="relative w-full select-none">
      {/* Compact OHLC Readout */}
      {activeCandle && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-[11px] font-mono tabular-nums text-[#8b9bb0] border-b border-[#202a38] bg-[#0f141b]">
          <span className="text-[#c8d3e1] font-medium">
            {pair} · {timeframe}
          </span>
          <span>
            A <span className="text-[#e5ebf3]">{formatPrice(pair, activeCandle.open)}</span>
          </span>
          <span>
            M <span className="text-[#e5ebf3]">{formatPrice(pair, activeCandle.high)}</span>
          </span>
          <span>
            m <span className="text-[#e5ebf3]">{formatPrice(pair, activeCandle.low)}</span>
          </span>
          <span>
            F{' '}
            <span
              className={
                activeCandle.close >= activeCandle.open
                  ? 'text-[#22c55e]'
                  : 'text-[#ef4444]'
              }
            >
              {formatPrice(pair, activeCandle.close)}
            </span>
          </span>
          <span>
            Spread <span className="text-[#e5ebf3]">{activeCandle.spreadPips.toFixed(1)}</span>
          </span>
          {overlays.ema && activeEma9 !== null && activeEma21 !== null && (
            <>
              <span className="text-[#60a5fa]">{computed.labels.fast} {formatPrice(pair, activeEma9)}</span>
              <span className="text-[#f59e0b]">{computed.labels.slow} {formatPrice(pair, activeEma21)}</span>
            </>
          )}
          {activeRsi !== null && (
            <span className="text-[#c8d3e1]">RSI {activeRsi.toFixed(1)}</span>
          )}
        </div>
      )}

      <canvas
        ref={canvasRef}
        data-testid="forex-candlestick-canvas"
        aria-label={`Gráfico de velas ${pair} ${timeframe}`}
        className="block w-full cursor-crosshair"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left - 10;
          const chartW = Math.max(80, rect.width - 84);
          if (x < 0 || x > chartW || visibleCandles.length === 0) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.floor((x / chartW) * visibleCandles.length);
          setHoverIdx(Math.max(0, Math.min(visibleCandles.length - 1, idx)));
        }}
        onMouseLeave={() => setHoverIdx(null)}
      />
    </div>
  );
}
