import { getPairSpec } from './constants';
import { PairSymbol } from '../types/forex';

export function formatCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (value < 0) return `-${formatted}`;
  if (showSign && value > 0) return `+${formatted}`;
  return formatted;
}

export function formatPercent(value: number, showSign = true, decimals = 2): string {
  const sign = showSign && value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(decimals).replace('.', ',')}%`;
}

export function formatPrice(pair: PairSymbol, price: number): string {
  const decimals = getPairSpec(pair).decimals;
  return price.toFixed(decimals);
}

export function formatPips(pips: number, showSign = true): string {
  const sign = showSign && pips > 0 ? '+' : pips < 0 ? '-' : '';
  return `${sign}${Math.abs(pips).toFixed(1).replace('.', ',')}`;
}

export function formatDateTime(epochMs: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(epochMs));
}

export function formatShortTime(epochMs: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(epochMs));
}

export function formatShortDate(epochMs: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(epochMs));
}

export function exportTradesToCSV(
  rows: {
    id: string;
    pair: string;
    side: string;
    lots: number;
    entryPrice: number;
    exitPrice: number;
    pips: number;
    netPnlUsd: number;
    rMultiple: number;
    strategyName: string;
    exitReason: string;
    openTime: number;
    closeTime: number;
  }[],
  filename: string
): void {
  const header = [
    'ID',
    'Par',
    'Direcao',
    'Lotes',
    'Entrada',
    'Saida',
    'Pips',
    'Resultado_USD',
    'R_Multiplo',
    'Estrategia',
    'Motivo_Saida',
    'Abertura_UTC',
    'Fechamento_UTC',
  ];
  const csvLines = [
    header.join(';'),
    ...rows.map((r) =>
      [
        r.id,
        r.pair,
        r.side === 'BUY' ? 'COMPRA' : 'VENDA',
        r.lots.toFixed(2),
        r.entryPrice,
        r.exitPrice,
        r.pips.toFixed(1),
        r.netPnlUsd.toFixed(2),
        r.rMultiple.toFixed(2),
        `"${r.strategyName.replace(/"/g, '""')}"`,
        `"${r.exitReason.replace(/"/g, '""')}"`,
        new Date(r.openTime).toISOString(),
        new Date(r.closeTime).toISOString(),
      ].join(';')
    ),
  ];

  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
