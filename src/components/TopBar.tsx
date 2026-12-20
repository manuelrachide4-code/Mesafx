import { Menu, Pause, Play } from 'lucide-react';
import { NavView } from '../types/forex';

interface TopBarProps {
  activeView: NavView;
  botRunning: boolean;
  onToggleBot: () => void;
  onOpenMobileMenu: () => void;
}

const VIEW_TITLES: Record<NavView, string> = {
  signals: 'Sinais Compra/Venda',
  deriv: 'Bot Deriv',
  ai: 'Análise IA',
  dashboard: 'Painel & Gráfico',
  customize: 'Moedas & Indicadores',
  strategies: 'Estratégias',
  backtest: 'Backtesting',
  risk: 'Gestão de Risco',
  history: 'Histórico & Diário',
  admin: 'Administração',
};

export function TopBar({
  activeView,
  botRunning,
  onToggleBot,
  onOpenMobileMenu,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-[#0b0f14]/95 backdrop-blur border-b border-[#202a38] px-4 lg:px-6 flex items-center justify-between gap-8">
      {/* Left: Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Abrir menu de navegação"
          className="lg:hidden p-1.5 -ml-1.5 text-[#8b9bb0] hover:text-[#e5ebf3] rounded-md"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm whitespace-nowrap truncate">
          <span className="text-[#8b9bb0] font-medium">MesaFX</span>
          <span className="text-[#3a4a60]" aria-hidden="true">/</span>
          <h1 className="font-display text-sm font-semibold text-[#e5ebf3] truncate">
            {VIEW_TITLES[activeView]}
          </h1>
        </div>
      </div>

      {/* Right: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onToggleBot}
          aria-pressed={botRunning}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            botRunning
              ? 'bg-[#1c2430] text-[#e5ebf3] border border-[#344358] hover:bg-[#253041]'
              : 'bg-[#3b82f6] text-white hover:bg-[#2563eb]'
          }`}
        >
          {botRunning ? (
            <>
              <Pause className="w-3.5 h-3.5" />
              <span>Pausar Bot</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" />
              <span>Iniciar Bot</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
