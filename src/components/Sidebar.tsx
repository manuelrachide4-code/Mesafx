import {
  Activity,
  BarChart3,
  Bot,
  Camera,
  Clock,
  CreditCard,
  LogOut,
  Radio,
  Settings2,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { NavView, UserProfileDoc } from '../types/forex';

interface SidebarProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  botRunning: boolean;
  activeStrategiesCount: number;
  openPositionsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  profile: UserProfileDoc;
  remainingMs: number;
  isAdmin: boolean;
  onOpenPaywall: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: { id: NavView; label: string; icon: typeof Activity }[] = [
  { id: 'signals', label: 'Sinais Compra/Venda', icon: Radio },
  { id: 'deriv', label: 'Bot Deriv', icon: Bot },
  { id: 'ai', label: 'Análise IA', icon: Camera },
  { id: 'dashboard', label: 'Painel & Gráfico', icon: Activity },
  { id: 'customize', label: 'Moedas & Indicadores', icon: Settings2 },
  { id: 'strategies', label: 'Estratégias', icon: SlidersHorizontal },
  { id: 'backtest', label: 'Backtesting', icon: BarChart3 },
  { id: 'risk', label: 'Gestão de Risco', icon: ShieldCheck },
  { id: 'history', label: 'Histórico & Diário', icon: Clock },
];

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  if (days >= 1) {
    const hours = Math.floor((totalSec % 86400) / 3600);
    return `${days}d ${hours}h`;
  }
  const hours = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (hours >= 1) {
    return `${String(hours).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function Sidebar({
  activeView,
  onSelectView,
  botRunning,
  activeStrategiesCount,
  openPositionsCount,
  mobileOpen,
  onCloseMobile,
  profile,
  remainingMs,
  isAdmin,
  onOpenPaywall,
  onSignOut,
}: SidebarProps) {
  const handleSelect = (view: NavView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const isPaid = profile.subscriptionStatus === 'active';

  const navContent = (
    <div className="flex h-full flex-col bg-[#11161e] border-r border-[#202a38]">
      {/* Brand Wordmark — clean, single line */}
      <div className="flex h-14 items-center justify-between px-5 border-b border-[#202a38]">
        <span className="font-display text-lg font-bold tracking-tight text-[#e5ebf3] whitespace-nowrap shrink-0">
          MesaFX
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="lg:hidden p-1.5 text-[#8b9bb0] hover:text-[#e5ebf3] rounded-md cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Navegação principal" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 text-left cursor-pointer ${
                active
                  ? 'bg-[#1a2433] text-[#e5ebf3] border border-[#2a384c]'
                  : 'text-[#8b9bb0] hover:text-[#e5ebf3] hover:bg-[#161d27] border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#3b82f6]' : 'text-[#6e7f96]'}`} />
              <span className="truncate">{item.label}</span>
              {item.id === 'dashboard' && openPositionsCount > 0 && (
                <span className="ml-auto font-mono text-xs tabular-nums text-[#8b9bb0]">
                  {openPositionsCount}
                </span>
              )}
              {item.id === 'strategies' && (
                <span className="ml-auto font-mono text-xs tabular-nums text-[#8b9bb0]">
                  {activeStrategiesCount}
                </span>
              )}
            </button>
          );
        })}

        {isAdmin && (
          <button
            type="button"
            onClick={() => handleSelect('admin')}
            aria-current={activeView === 'admin' ? 'page' : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 text-left cursor-pointer mt-2 pt-2 border-t ${
              activeView === 'admin'
                ? 'bg-[#1a2433] text-[#e5ebf3] border-[#2a384c]'
                : 'text-[#93c5fd] hover:text-[#e5ebf3] hover:bg-[#161d27] border-[#1f2937]'
            }`}
          >
            <Shield className="w-4 h-4 shrink-0 text-[#3b82f6]" />
            <span className="truncate">Administração</span>
          </button>
        )}
      </nav>

      {/* Trial & Account Footer */}
      <div className="px-4 py-4 border-t border-[#202a38] space-y-3 text-xs">
        <div className="flex items-center justify-between text-[#8b9bb0]">
          <span>Bot</span>
          <span
            className={`font-medium ${
              botRunning ? 'text-[#22c55e]' : 'text-[#d97706]'
            }`}
          >
            {botRunning ? 'Ativo' : 'Pausado'}
          </span>
        </div>

        <div className="pt-2.5 border-t border-[#1a222d] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8b9bb0]">
              {isAdmin
                ? 'Acesso'
                : isPaid
                ? profile.subscriptionPlan === 'weekly'
                  ? 'Semanal'
                  : 'Mensal'
                : 'Teste / Tempo'}
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                isAdmin
                  ? 'text-[#60a5fa]'
                  : isPaid
                  ? 'text-[#22c55e]'
                  : remainingMs <= 5 * 60 * 1000
                  ? 'text-[#ef4444]'
                  : 'text-[#e5ebf3]'
              }`}
            >
              {isAdmin
                ? 'Admin'
                : isPaid
                ? profile.trialEndsAtMs > profile.trialStartedAtMs + 60 * 60 * 1000
                  ? formatCountdown(remainingMs)
                  : 'Ativo'
                : formatCountdown(remainingMs)}
            </span>
          </div>

          {!isPaid && !isAdmin && (
            <button
              type="button"
              onClick={() => {
                onOpenPaywall();
                onCloseMobile();
              }}
              className="w-full py-2 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#e5ebf3] bg-[#1b2738] hover:bg-[#24344b] border border-[#324663] rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5 text-[#60a5fa]" />
              <span>Ativar 1.200 MT</span>
            </button>
          )}
        </div>

        <div className="pt-2.5 border-t border-[#1a222d] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[#e5ebf3] font-medium truncate">{profile.displayName}</div>
            <div className="text-[11px] text-[#73849b] truncate">{profile.email}</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sair da conta"
            title="Sair da conta"
            className="p-1.5 text-[#8b9bb0] hover:text-[#f87171] rounded-md shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
