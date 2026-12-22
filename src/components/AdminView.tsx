import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  adminActivateUserPlan,
  adminActivateWeeklyPlan,
  adminConfirmPaymentAndActivate,
  adminExpireUser,
  adminGrantMinutes,
  adminRejectPayment,
  listAllPayments,
  listAllUsers,
} from '../services/adminService';
import {
  AppPublicConfig,
  DEFAULT_APP_PUBLIC_CONFIG,
  fetchAppPublicConfig,
  fetchIntegrationsStatus,
  IntegrationsStatusPayload,
  saveAppPublicConfig,
} from '../services/configService';
import { AdminPaymentRow, AdminUserRow, SubscriptionPlan } from '../types/forex';

interface AdminViewProps {
  currentUserEmail: string;
  emailVerified: boolean;
}

type AdminTab = 'users' | 'payments' | 'settings';
type UserFilter = 'all' | 'trial' | 'active' | 'expired';
type PaymentFilter = 'all' | 'pending' | 'completed' | 'failed';

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  try {
    return new Intl.DateTimeFormat('pt-PT', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

function formatPlanLabel(plan: SubscriptionPlan): string {
  if (plan === 'monthly_1200_mzn') return 'Mensal (30d)';
  if (plan === 'weekly') return 'Semanal (7d)';
  if (plan === 'custom_minutes') return 'Minutos';
  return 'Teste 40m';
}

function hasPaidExpiry(row: AdminUserRow): boolean {
  return (
    row.subscriptionStatus === 'active' &&
    row.trialEndsAtMs > row.trialStartedAtMs + 60 * 60 * 1000
  );
}

function formatRemaining(row: AdminUserRow, nowMs: number): string {
  if (row.subscriptionStatus === 'expired') return 'Expirado';
  if (row.subscriptionStatus === 'active' && !hasPaidExpiry(row)) {
    return 'Ativo';
  }
  const diff = row.trialEndsAtMs - nowMs;
  if (diff <= 0) return 'Expirado';
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  if (days >= 1) {
    const hours = Math.floor((totalSec % 86400) / 3600);
    return `${days}d ${hours}h rest.`;
  }
  const hours = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (hours >= 1) {
    return `${String(hours).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} rest.`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} rest.`;
}

function getEffectiveStatus(row: AdminUserRow, nowMs: number): AdminUserRow['subscriptionStatus'] {
  if (row.subscriptionStatus === 'expired') return 'expired';
  if (row.subscriptionStatus === 'active') {
    if (hasPaidExpiry(row) && row.trialEndsAtMs <= nowMs) return 'expired';
    return 'active';
  }
  if (row.trialEndsAtMs <= nowMs) return 'expired';
  return 'trial';
}

export function AdminView({ currentUserEmail, emailVerified }: AdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('users');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [minutesTarget, setMinutesTarget] = useState<AdminUserRow | null>(null);
  const [customMinutes, setCustomMinutes] = useState('40');
  const [extendCurrent, setExtendCurrent] = useState(false);
  const [appConfigForm, setAppConfigForm] = useState<AppPublicConfig>({
    ...DEFAULT_APP_PUBLIC_CONFIG,
  });
  const [integrationsStatus, setIntegrationsStatus] = useState<IntegrationsStatusPayload | null>(
    null
  );
  const [savingConfig, setSavingConfig] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const refreshAll = useCallback(async () => {
    if (!emailVerified) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [u, p, cfg, intStatus] = await Promise.all([
        listAllUsers(),
        listAllPayments(),
        fetchAppPublicConfig(),
        fetchIntegrationsStatus(),
      ]);
      setUsers(u);
      setPayments(p);
      setAppConfigForm(cfg);
      setIntegrationsStatus(intStatus);
    } catch {
      setError(
        'Não foi possível carregar os dados do Firestore. Verifique se iniciou sessão com Google na conta de administrador.'
      );
    } finally {
      setLoading(false);
    }
  }, [emailVerified]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const userById = useMemo(() => {
    const map = new Map<string, AdminUserRow>();
    for (const u of users) map.set(u.uid, u);
    return map;
  }, [users]);

  const metrics = useMemo(() => {
    let active = 0;
    let trial = 0;
    let expired = 0;
    for (const u of users) {
      const st = getEffectiveStatus(u, nowMs);
      if (st === 'active') active += 1;
      else if (st === 'trial') trial += 1;
      else expired += 1;
    }
    let completedPayments = 0;
    let pendingPayments = 0;
    let revenueMzn = 0;
    for (const p of payments) {
      if (p.status === 'completed') {
        completedPayments += 1;
        revenueMzn += p.amountMzn;
      } else if (p.status === 'pending') {
        pendingPayments += 1;
      }
    }
    return {
      totalUsers: users.length,
      active,
      trial,
      expired,
      completedPayments,
      pendingPayments,
      revenueMzn,
    };
  }, [users, payments, nowMs]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const st = getEffectiveStatus(u, nowMs);
      if (userFilter !== 'all' && st !== userFilter) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userFilter, nowMs]);

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (paymentFilter !== 'all' && p.status !== paymentFilter) return false;
      if (!q) return true;
      const owner = userById.get(p.ownerId);
      return (
        p.reference.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        p.ownerId.toLowerCase().includes(q) ||
        (owner?.email.toLowerCase().includes(q) ?? false)
      );
    });
  }, [payments, paymentSearch, paymentFilter, userById]);

  const runAction = async (
    key: string,
    action: () => Promise<void>,
    successText: string
  ) => {
    setBusyId(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(successText);
    } catch {
      setError('A operação falhou. Tente novamente.');
    } finally {
      setBusyId(null);
    }
  };

  const handleActivateMonthly = (u: AdminUserRow) =>
    void runAction(
      `mon-${u.uid}`,
      async () => {
        const endsMs = await adminActivateUserPlan(u.uid);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'active',
                  subscriptionPlan: 'monthly_1200_mzn',
                  trialEndsAtMs: endsMs,
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Plano mensal (30 dias) de ${u.email || u.displayName} ativado.`
    );

  const handleActivateWeekly = (u: AdminUserRow) =>
    void runAction(
      `wek-${u.uid}`,
      async () => {
        const endsMs = await adminActivateWeeklyPlan(u.uid);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'active',
                  subscriptionPlan: 'weekly',
                  trialEndsAtMs: endsMs,
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Plano semanal (7 dias) de ${u.email || u.displayName} ativado.`
    );

  const handleApplyMinutes = (u: AdminUserRow, mins: number, extend: boolean) => {
    const safeMins = Math.max(1, Math.min(43200, Math.round(mins)));
    void runAction(
      `min-${u.uid}`,
      async () => {
        const endsMs = await adminGrantMinutes(u.uid, safeMins, u.trialEndsAtMs, extend);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'trial',
                  subscriptionPlan: safeMins === 40 && !extend ? 'trial_40m' : 'custom_minutes',
                  trialEndsAtMs: endsMs,
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
        setMinutesTarget(null);
      },
      `${extend ? 'Adicionados' : 'Definidos'} ${safeMins} min para ${u.email || u.displayName}.`
    );
  };

  const handleExpire = (u: AdminUserRow) =>
    void runAction(
      `exp-${u.uid}`,
      async () => {
        await adminExpireUser(u.uid);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'expired',
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Acesso de ${u.email || u.displayName} bloqueado.`
    );

  const handleConfirmPayment = (p: AdminPaymentRow) =>
    void runAction(
      `ok-${p.id}`,
      async () => {
        const endsMs = await adminConfirmPaymentAndActivate(p.ownerId, p.id);
        setPayments((prev) =>
          prev.map((row) =>
            row.id === p.id && row.ownerId === p.ownerId
              ? { ...row, status: 'completed' }
              : row
          )
        );
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === p.ownerId
              ? {
                  ...row,
                  subscriptionStatus: 'active',
                  subscriptionPlan: 'monthly_1200_mzn',
                  trialEndsAtMs: endsMs,
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Pagamento ${p.reference} confirmado (30 dias ativados).`
    );

  const handleRejectPayment = (p: AdminPaymentRow) =>
    void runAction(
      `no-${p.id}`,
      async () => {
        await adminRejectPayment(p.ownerId, p.id);
        setPayments((prev) =>
          prev.map((row) =>
            row.id === p.id && row.ownerId === p.ownerId
              ? { ...row, status: 'failed' }
              : row
          )
        );
      },
      `Pagamento ${p.reference} marcado como falhado.`
    );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#3b82f6]" />
            <h2 className="font-display text-xl font-semibold text-[#e5ebf3]">
              Painel Administrativo
            </h2>
          </div>
          <p className="text-sm text-[#8b9bb0] mt-1">
            Conta administradora: <span className="text-[#cbd5e1]">{currentUserEmail}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-[#161d27] hover:bg-[#1e2736] border border-[#2a384c] text-[#e5ebf3] rounded-md transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar lista</span>
        </button>
      </div>

      {/* Email verification warning */}
      {!emailVerified && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-md bg-[#2a1f10] border border-[#6e4d18] text-xs text-[#fcd34d]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            O seu email ainda não está verificado. Para que as regras de segurança do Firestore
            autorizem a leitura de todos os utilizadores, entre com <strong>Google</strong> usando{' '}
            <span className="font-mono">{ADMIN_EMAIL}</span> ou verifique o seu email.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-md bg-[#2c1517] border border-[#66262b] text-xs text-[#fca5a5]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="p-3.5 rounded-md bg-[#10261b] border border-[#1f5c3a] text-xs text-[#86efac]"
        >
          {notice}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="flex items-center justify-between text-xs text-[#8b9bb0]">
            <span>Utilizadores</span>
            <Users className="w-4 h-4 text-[#60a5fa]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-2">
            {metrics.totalUsers}
          </div>
          <div className="text-[11px] text-[#73849b] mt-1">
            {metrics.expired} expirados
          </div>
        </div>

        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="flex items-center justify-between text-xs text-[#8b9bb0]">
            <span>Em teste (40m)</span>
            <Clock className="w-4 h-4 text-[#d97706]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-2">
            {metrics.trial}
          </div>
          <div className="text-[11px] text-[#73849b] mt-1">Ativos agora</div>
        </div>

        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="flex items-center justify-between text-xs text-[#8b9bb0]">
            <span>Planos ativos</span>
            <CheckCircle2 className="w-4 h-4 text-[#22c55e]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-2">
            {metrics.active}
          </div>
          <div className="text-[11px] text-[#73849b] mt-1">Mensal / Semanal</div>
        </div>

        <div className="bg-[#11161e] border border-[#202a38] rounded-md p-4">
          <div className="flex items-center justify-between text-xs text-[#8b9bb0]">
            <span>Receita confirmada</span>
            <CreditCard className="w-4 h-4 text-[#22c55e]" />
          </div>
          <div className="font-mono tabular-nums text-2xl font-semibold text-[#e5ebf3] mt-2">
            {metrics.revenueMzn.toLocaleString('pt-PT')} MT
          </div>
          <div className="text-[11px] text-[#73849b] mt-1">
            {metrics.pendingPayments} pendentes
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#11161e] border border-[#202a38] rounded-md w-fit">
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'users'
              ? 'bg-[#1a2433] text-[#e5ebf3]'
              : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
          }`}
        >
          Utilizadores ({users.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('payments')}
          className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'payments'
              ? 'bg-[#1a2433] text-[#e5ebf3]'
              : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
          }`}
        >
          Pagamentos M-Pesa ({payments.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('settings')}
          className={`px-4 py-2 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
            tab === 'settings'
              ? 'bg-[#1a2433] text-[#e5ebf3]'
              : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Configurações</span>
        </button>
      </div>

      {/* USERS TAB */}
      {tab === 'users' && (
        <div className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="p-4 border-b border-[#202a38] flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Pesquisar por nome ou email..."
                className="w-full h-9 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md pl-9 pr-3 text-xs text-[#e5ebf3] placeholder:text-[#64748b]"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'trial', label: 'Em teste' },
                  { id: 'active', label: 'Ativos' },
                  { id: 'expired', label: 'Expirados' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setUserFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    userFilter === f.id
                      ? 'bg-[#1a2433] border-[#3b82f6] text-[#e5ebf3]'
                      : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#202a38] text-[11px] uppercase tracking-wider text-[#73849b] bg-[#0e131a]">
                  <th className="py-3 px-4 font-medium">Utilizador</th>
                  <th className="py-3 px-4 font-medium">Estado</th>
                  <th className="py-3 px-4 font-medium">Plano</th>
                  <th className="py-3 px-4 font-medium">Teste / Validade</th>
                  <th className="py-3 px-4 font-medium">Criado em</th>
                  <th className="py-3 px-4 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a222d]">
                {loading && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#8b9bb0]">
                      A carregar utilizadores...
                    </td>
                  </tr>
                )}

                {!loading && filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#8b9bb0]">
                      Nenhum utilizador encontrado.
                    </td>
                  </tr>
                )}

                {!loading &&
                  filteredUsers.map((u) => {
                    const st = getEffectiveStatus(u, nowMs);
                    const isSelfAdmin = u.email.toLowerCase() === ADMIN_EMAIL;
                    return (
                      <tr key={u.uid} className="hover:bg-[#141b24] transition-colors">
                        <td className="py-3 px-4 min-w-[200px]">
                          <div className="font-medium text-[#e5ebf3] truncate max-w-[240px]">
                            {u.displayName || 'Trader'}
                            {isSelfAdmin && (
                              <span className="ml-2 text-[11px] text-[#60a5fa] font-normal">
                                Admin
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#73849b] truncate max-w-[240px]">
                            {u.email || u.uid}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              st === 'active'
                                ? 'text-[#22c55e]'
                                : st === 'trial'
                                ? 'text-[#d97706]'
                                : 'text-[#ef4444]'
                            }`}
                          >
                            {st === 'active'
                              ? 'Ativo'
                              : st === 'trial'
                              ? 'Em teste'
                              : 'Expirado'}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[#cbd5e1]">
                          {formatPlanLabel(u.subscriptionPlan)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[#8b9bb0]">
                          {formatRemaining(u, nowMs)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[#73849b]">
                          {formatDateTime(u.trialStartedAtMs)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => handleActivateMonthly(u)}
                              title="Ativar 30 dias (Mensal)"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#10261b] hover:bg-[#163827] border border-[#1f5c3a] text-[#86efac] rounded-md disabled:opacity-50 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Mensal</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => handleActivateWeekly(u)}
                              title="Ativar 7 dias (Semanal)"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#132238] hover:bg-[#1a2e4a] border border-[#2a4a73] text-[#93c5fd] rounded-md disabled:opacity-50 cursor-pointer"
                            >
                              <Calendar className="w-3 h-3" />
                              <span>Semanal</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => {
                                setMinutesTarget(u);
                                setCustomMinutes('40');
                                setExtendCurrent(u.trialEndsAtMs > nowMs && st !== 'expired');
                              }}
                              title="Definir ou somar minutos"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#161d27] hover:bg-[#1e2736] border border-[#2a384c] text-[#e5ebf3] rounded-md disabled:opacity-50 cursor-pointer"
                            >
                              <Clock className="w-3 h-3" />
                              <span>Minutos</span>
                            </button>
                            {!isSelfAdmin && u.subscriptionStatus !== 'expired' && (
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleExpire(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#2c1517] hover:bg-[#3d1c20] border border-[#66262b] text-[#fca5a5] rounded-md disabled:opacity-50 cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Bloquear</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PAYMENTS TAB */}
      {tab === 'payments' && (
        <div className="bg-[#11161e] border border-[#202a38] rounded-md overflow-hidden">
          <div className="p-4 border-b border-[#202a38] flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
                placeholder="Pesquisar referência, telefone ou email..."
                className="w-full h-9 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md pl-9 pr-3 text-xs text-[#e5ebf3] placeholder:text-[#64748b]"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'pending', label: 'Pendentes' },
                  { id: 'completed', label: 'Confirmados' },
                  { id: 'failed', label: 'Falhados' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPaymentFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    paymentFilter === f.id
                      ? 'bg-[#1a2433] border-[#3b82f6] text-[#e5ebf3]'
                      : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#202a38] text-[11px] uppercase tracking-wider text-[#73849b] bg-[#0e131a]">
                  <th className="py-3 px-4 font-medium">Referência</th>
                  <th className="py-3 px-4 font-medium">Cliente</th>
                  <th className="py-3 px-4 font-medium">Telefone</th>
                  <th className="py-3 px-4 font-medium">Valor</th>
                  <th className="py-3 px-4 font-medium">Estado</th>
                  <th className="py-3 px-4 font-medium">Data</th>
                  <th className="py-3 px-4 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a222d]">
                {loading && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#8b9bb0]">
                      A carregar pagamentos...
                    </td>
                  </tr>
                )}

                {!loading && filteredPayments.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#8b9bb0]">
                      Nenhum pagamento registado ainda.
                    </td>
                  </tr>
                )}

                {!loading &&
                  filteredPayments.map((p) => {
                    const owner = userById.get(p.ownerId);
                    return (
                      <tr key={`${p.ownerId}-${p.id}`} className="hover:bg-[#141b24] transition-colors">
                        <td className="py-3 px-4 font-mono text-[#e5ebf3] whitespace-nowrap">
                          {p.reference}
                        </td>
                        <td className="py-3 px-4 min-w-[160px]">
                          <div className="text-[#cbd5e1] truncate max-w-[200px]">
                            {owner?.displayName || '—'}
                          </div>
                          <div className="text-[11px] text-[#73849b] truncate max-w-[200px]">
                            {owner?.email || p.ownerId}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[#cbd5e1] whitespace-nowrap">
                          {p.phone}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-[#e5ebf3] whitespace-nowrap">
                          {p.amountMzn.toLocaleString('pt-PT')} MT
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              p.status === 'completed'
                                ? 'text-[#22c55e]'
                                : p.status === 'pending'
                                ? 'text-[#d97706]'
                                : 'text-[#ef4444]'
                            }`}
                          >
                            {p.status === 'completed'
                              ? 'Confirmado'
                              : p.status === 'pending'
                              ? 'Pendente'
                              : 'Falhado'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-[#73849b] whitespace-nowrap">
                          {formatDateTime(p.createdAtMs)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right">
                          {p.status === 'pending' && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleConfirmPayment(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#10261b] hover:bg-[#163827] border border-[#1f5c3a] text-[#86efac] rounded-md disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Confirmar e Ativar</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleRejectPayment(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#2c1517] hover:bg-[#3d1c20] border border-[#66262b] text-[#fca5a5] rounded-md disabled:opacity-50 cursor-pointer"
                              >
                                Recusar
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SETTINGS TAB (Firestore public config + Vercel integration status) */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Firestore-synced public settings */}
          <div className="lg:col-span-7 bg-[#11161e] border border-[#202a38] rounded-md p-5 space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
                Definições no Firebase Firestore
              </h3>
              <p className="text-xs text-[#8b9bb0] mt-1">
                Guardadas em <span className="font-mono">appConfig/public</span> e sincronizadas
                automaticamente entre preview e Vercel. Não coloque chaves API privadas aqui.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label htmlFor="cfg-price" className="block text-[#cbd5e1] mb-1.5">
                  Preço mensal (MT)
                </label>
                <input
                  id="cfg-price"
                  type="number"
                  min={1}
                  max={1000000}
                  value={appConfigForm.priceMzn}
                  onChange={(e) =>
                    setAppConfigForm((prev) => ({
                      ...prev,
                      priceMzn: Number(e.target.value) || 1200,
                    }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-sm text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="cfg-trial" className="block text-[#cbd5e1] mb-1.5">
                  Teste grátis (minutos)
                </label>
                <input
                  id="cfg-trial"
                  type="number"
                  min={1}
                  max={43200}
                  value={appConfigForm.trialMinutes}
                  onChange={(e) =>
                    setAppConfigForm((prev) => ({
                      ...prev,
                      trialMinutes: Number(e.target.value) || 40,
                    }))
                  }
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-sm text-[#e5ebf3]"
                />
              </div>

              <div>
                <label htmlFor="cfg-mpesa-manual" className="block text-[#cbd5e1] mb-1.5">
                  Número M-Pesa manual (alternativa)
                </label>
                <input
                  id="cfg-mpesa-manual"
                  type="tel"
                  value={appConfigForm.mpesaManualNumber}
                  onChange={(e) =>
                    setAppConfigForm((prev) => ({
                      ...prev,
                      mpesaManualNumber: e.target.value,
                    }))
                  }
                  placeholder="Ex.: 25884XXXXXXX"
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-sm text-[#e5ebf3] placeholder:text-[#64748b]"
                />
              </div>

              <div>
                <label htmlFor="cfg-whatsapp" className="block text-[#cbd5e1] mb-1.5">
                  WhatsApp de suporte
                </label>
                <input
                  id="cfg-whatsapp"
                  type="tel"
                  value={appConfigForm.supportWhatsApp}
                  onChange={(e) =>
                    setAppConfigForm((prev) => ({
                      ...prev,
                      supportWhatsApp: e.target.value,
                    }))
                  }
                  placeholder="Ex.: 25884XXXXXXX"
                  className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-sm text-[#e5ebf3] placeholder:text-[#64748b]"
                />
              </div>
            </div>

            <div className="text-xs">
              <label htmlFor="cfg-notice" className="block text-[#cbd5e1] mb-1.5">
                Mensagem para clientes no ecrã de pagamento (opcional)
              </label>
              <textarea
                id="cfg-notice"
                rows={2}
                maxLength={240}
                value={appConfigForm.paymentNotice}
                onChange={(e) =>
                  setAppConfigForm((prev) => ({
                    ...prev,
                    paymentNotice: e.target.value,
                  }))
                }
                placeholder="Ex.: Envie o comprovativo no WhatsApp após transferir para ativação rápida."
                className="w-full bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md p-3 text-xs text-[#e5ebf3] placeholder:text-[#64748b]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-[#73849b]">
                {appConfigForm.updatedAtMs
                  ? `Última gravação: ${formatDateTime(appConfigForm.updatedAtMs)}`
                  : 'Ainda não gravado no Firestore (a usar valores padrão).'}
              </span>
              <button
                type="button"
                disabled={savingConfig || !emailVerified}
                onClick={async () => {
                  setSavingConfig(true);
                  setError(null);
                  setNotice(null);
                  try {
                    const saved = await saveAppPublicConfig(appConfigForm, currentUserEmail);
                    setAppConfigForm(saved);
                    setNotice('Configurações guardadas no Firebase Firestore.');
                  } catch {
                    setError('Não foi possível guardar no Firestore. Confirme o login de administrador.');
                  } finally {
                    setSavingConfig(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 h-10 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingConfig ? 'A guardar...' : 'Guardar no Firebase'}</span>
              </button>
            </div>
          </div>

          {/* Live integration status (booleans only — no secret values ever sent to browser) */}
          <div className="lg:col-span-5 bg-[#11161e] border border-[#202a38] rounded-md p-5 space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
                Estado das chaves neste domínio
              </h3>
              <p className="text-[11px] text-[#8b9bb0] mt-1 font-mono break-all">
                {integrationsStatus?.host || window.location.host}
              </p>
            </div>

            <div className="space-y-2 text-xs">
              {(
                [
                  { key: 'fastforex', label: 'FASTFOREX_API_KEY', desc: 'Cotações e sinais reais' },
                  { key: 'mpesa', label: 'MPESA_API_KEY', desc: 'Cobrança automática M-Pesa' },
                  { key: 'gemini', label: 'GEMINI_API_KEY', desc: 'Análise de gráficos IA' },
                  { key: 'derivClientId', label: 'DERIV_CLIENT_ID', desc: 'Login OAuth Deriv' },
                  { key: 'derivSessionSecret', label: 'DERIV_SESSION_SECRET', desc: 'Cookies seguros Vercel' },
                ] as const
              ).map((item) => {
                const ok = Boolean(integrationsStatus?.integrations[item.key]);
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-md bg-[#0b0f14] border border-[#1d2735]"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-[#e5ebf3] truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-[#73849b]">{item.desc}</div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap ${
                        ok ? 'text-[#22c55e]' : 'text-[#d97706]'
                      }`}
                    >
                      {integrationsStatus === null ? '—' : ok ? 'Ativa' : 'Em falta'}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const template = [
                    'FASTFOREX_API_KEY=',
                    'MPESA_API_KEY=',
                    'GEMINI_API_KEY=',
                    'DERIV_CLIENT_ID=',
                    'DERIV_SESSION_SECRET=',
                  ].join('\n');
                  try {
                    await navigator.clipboard.writeText(template);
                    setCopiedEnv(true);
                    window.setTimeout(() => setCopiedEnv(false), 2000);
                  } catch {
                    setNotice('Copie os 5 nomes acima para Vercel → Settings → Environment Variables.');
                  }
                }}
                className="w-full h-10 inline-flex items-center justify-center gap-2 bg-[#161d27] hover:bg-[#1e2736] border border-[#2a384c] text-[#e5ebf3] text-xs font-semibold rounded-md cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedEnv ? 'Nomes copiados!' : 'Copiar nomes para Vercel'}</span>
              </button>
              <p className="text-[11px] text-[#73849b] leading-relaxed">
                Por segurança, chaves API privadas nunca ficam legíveis no navegador. Em produção
                na Vercel, adicione-as em{' '}
                <span className="text-[#cbd5e1]">Settings → Environment Variables</span> e faça{' '}
                <span className="text-[#cbd5e1]">Redeploy</span>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Custom Minutes Modal */}
      {minutesTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Atualizar tempo em minutos"
        >
          <div className="w-full max-w-sm bg-[#11161e] border border-[#293546] rounded-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#e5ebf3]">
                  Atualizar tempo (minutos)
                </h3>
                <p className="text-xs text-[#8b9bb0] mt-0.5 truncate max-w-[260px]">
                  {minutesTarget.email || minutesTarget.displayName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMinutesTarget(null)}
                aria-label="Fechar"
                className="p-1 text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[15, 40, 60, 120].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCustomMinutes(String(m))}
                  className={`py-2 text-xs font-mono font-semibold rounded-md border cursor-pointer transition-colors ${
                    Number(customMinutes) === m
                      ? 'bg-[#1a2940] border-[#3b82f6] text-[#e5ebf3]'
                      : 'bg-[#0b0f14] border-[#202a38] text-[#8b9bb0] hover:text-[#e5ebf3]'
                  }`}
                >
                  {m}m
                </button>
              ))}
            </div>

            <div>
              <label htmlFor="admin-custom-minutes" className="block text-xs text-[#cbd5e1] mb-1.5">
                Quantidade de minutos (1 a 43200)
              </label>
              <input
                id="admin-custom-minutes"
                type="number"
                min={1}
                max={43200}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="w-full h-10 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3 font-mono text-sm text-[#e5ebf3]"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={extendCurrent}
                onChange={(e) => setExtendCurrent(e.target.checked)}
                className="accent-[#3b82f6]"
              />
              <span>Somar ao tempo restante atual</span>
            </label>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => {
                  handleActivateWeekly(minutesTarget);
                  setMinutesTarget(null);
                }}
                className="h-9 text-xs font-semibold bg-[#132238] hover:bg-[#1a2e4a] border border-[#2a4a73] text-[#93c5fd] rounded-md cursor-pointer"
              >
                Semanal (7d)
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => {
                  handleActivateMonthly(minutesTarget);
                  setMinutesTarget(null);
                }}
                className="h-9 text-xs font-semibold bg-[#10261b] hover:bg-[#163827] border border-[#1f5c3a] text-[#86efac] rounded-md cursor-pointer"
              >
                Mensal (30d)
              </button>
            </div>

            <button
              type="button"
              disabled={busyId !== null || !(Number(customMinutes) >= 1)}
              onClick={() =>
                handleApplyMinutes(minutesTarget, Number(customMinutes) || 40, extendCurrent)
              }
              className="w-full h-10 text-xs font-semibold bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white rounded-md cursor-pointer"
            >
              Aplicar {Math.max(1, Math.min(43200, Math.round(Number(customMinutes) || 40)))} min
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
