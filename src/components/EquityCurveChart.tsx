import { useEffect, useRef, useState } from 'react';
import { formatCurrency, formatPercent, formatShortDate } from '../engine/format';
import { EquityPoint } from '../types/forex';

interface EquityCurveChartProps {
  points: EquityPoint[];
  initialCapital: number;
  height?: number;
}

export function EquityCurveChart({
  points,
  initialCapital,
  height = 300,
}: EquityCurveChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(800);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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
    if (!canvas || points.length === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#0f141b';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 12;
    const padRight = 84;
    const padTop = 18;
    const padBottom = 24;
    const ddH = 62;
    const gap = 16;
    const mainH = Math.max(100, height - padTop - padBottom - ddH - gap);
    const ddTop = padTop + mainH + gap;
    const chartW = Math.max(80, width - padLeft - padRight);

    let minEq = initialCapital;
    let maxEq = initialCapital;
    let maxDD = 1;
    for (const p of points) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
      if (p.benchmark < minEq) minEq = p.benchmark;
      if (p.benchmark > maxEq) maxEq = p.benchmark;
      if (p.drawdownPct > maxDD) maxDD = p.drawdownPct;
    }

    const eqPad = Math.max(initialCapital * 0.005, (maxEq - minEq) * 0.12);
    const yMin = minEq - eqPad;
    const yMax = maxEq + eqPad;
    const toX = (i: number) =>
      padLeft + (i / Math.max(1, points.length - 1)) * chartW;
    const toY = (v: number) =>
      padTop + ((yMax - v) / Math.max(1, yMax - yMin)) * mainH;
    const toDDY = (dd: number) => ddTop + (dd / Math.max(1, maxDD * 1.15)) * ddH;

    // Grid
    ctx.strokeStyle = '#1b232e';
    ctx.lineWidth = 1;
    ctx.font = '10.5px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#73849b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= 4; i++) {
      const val = yMin + ((yMax - yMin) * i) / 4;
      const y = Math.round(toY(val)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillText(`$${(val / 1000).toFixed(1)}k`, width - padRight + 8, y);
    }

    // Baseline
    const baseY = Math.round(toY(initialCapital)) + 0.5;
    ctx.save();
    ctx.strokeStyle = '#334257';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padLeft, baseY);
    ctx.lineTo(width - padRight, baseY);
    ctx.stroke();
    ctx.restore();

    // Benchmark curve
    ctx.strokeStyle = 'rgba(139, 155, 176, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = toX(i);
      const y = toY(p.benchmark);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Equity area fill
    const finalProfitable =
      points[points.length - 1].equity >= initialCapital;
    const eqColor = finalProfitable ? '#22c55e' : '#ef4444';
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = toX(i);
      const y = toY(p.equity);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(toX(points.length - 1), padTop + mainH);
    ctx.lineTo(toX(0), padTop + mainH);
    ctx.closePath();
    ctx.fillStyle = finalProfitable
      ? 'rgba(34, 197, 94, 0.08)'
      : 'rgba(239, 68, 68, 0.08)';
    ctx.fill();

    // Equity stroke
    ctx.strokeStyle = eqColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = toX(i);
      const y = toY(p.equity);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Drawdown sub-pane
    ctx.strokeStyle = '#202a38';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, ddTop - 8);
    ctx.lineTo(width - padRight, ddTop - 8);
    ctx.stroke();

    ctx.fillStyle = '#8b9bb0';
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Drawdown (%)', padLeft + 2, ddTop);
    ctx.textBaseline = 'middle';
    ctx.fillText(`-${maxDD.toFixed(1)}%`, width - padRight + 8, toDDY(maxDD));

    ctx.beginPath();
    ctx.moveTo(toX(0), ddTop);
    points.forEach((p, i) => {
      ctx.lineTo(toX(i), toDDY(p.drawdownPct));
    });
    ctx.lineTo(toX(points.length - 1), ddTop);
    ctx.closePath();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
    ctx.fill();

    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(toX(i), toDDY(p.drawdownPct));
      else ctx.lineTo(toX(i), toDDY(p.drawdownPct));
    });
    ctx.stroke();

    // Date ticks
    const step = Math.max(1, Math.floor(points.length / 6));
    ctx.fillStyle = '#73849b';
    ctx.textBaseline = 'top';
    for (let i = 0; i < points.length; i += step) {
      ctx.textAlign = i === 0 ? 'left' : i + step >= points.length ? 'right' : 'center';
      ctx.fillText(formatShortDate(points[i].time), toX(i), height - 16);
    }

    // Hover line
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length) {
      const x = Math.round(toX(hoverIdx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, ddTop + ddH);
      ctx.stroke();
      ctx.restore();
    }
  }, [width, height, points, initialCapital, hoverIdx]);

  const active =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length
      ? points[hoverIdx]
      : points[points.length - 1];

  return (
    <div ref={containerRef} className="w-full select-none">
      {active && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2 text-[11px] font-mono tabular-nums text-[#8b9bb0] border-b border-[#202a38] bg-[#0f141b]">
          <span className="text-[#c8d3e1]">
            {formatShortDate(active.time)}
          </span>
          <span>
            Patrimônio{' '}
            <span className="text-[#e5ebf3] font-medium">
              {formatCurrency(active.equity)}
            </span>
          </span>
          <span>
            Retorno{' '}
            <span
              className={
                active.equity >= initialCapital
                  ? 'text-[#22c55e]'
                  : 'text-[#ef4444]'
              }
            >
              {formatPercent(
                ((active.equity - initialCapital) / Math.max(1, initialCapital)) * 100
              )}
            </span>
          </span>
          <span>
            Buy & Hold{' '}
            <span className="text-[#c8d3e1]">
              {formatCurrency(active.benchmark)}
            </span>
          </span>
          <span>
            Drawdown{' '}
            <span className="text-[#ef4444]">
              -{active.drawdownPct.toFixed(2).replace('.', ',')}%
            </span>
          </span>
        </div>
      )}
      <canvas
        ref={canvasRef}
        data-testid="equity-curve-canvas"
        aria-label="Curva de patrimônio e drawdown do backtest"
        className="block w-full cursor-crosshair"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left - 12;
          const chartW = Math.max(80, rect.width - 96);
          if (x < 0 || x > chartW || points.length === 0) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.round((x / chartW) * (points.length - 1));
          setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
        }}
        onMouseLeave={() => setHoverIdx(null)}
      />
    </div>
  );
}
