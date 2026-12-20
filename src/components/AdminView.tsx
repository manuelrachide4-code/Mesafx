import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  adminActivateUserPlan,
  adminConfirmPaymentAndActivate,
  adminExpireUser,
  adminRejectPayment,
  adminResetTrial,
  listAllPayments,
  listAllUsers,
} from '../services/adminService';
import { AdminPaymentRow, AdminUserRow } from '../types/forex';

interface AdminViewProps {
  currentUserEmail: string;
  emailVerified: boolean;
}

type AdminTab = 'users' | 'payments';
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

function formatTrialRemaining(row: AdminUserRow, nowMs: number): string {
  if (row.subscriptionStatus === 'active') return 'Acesso ativo';
  const diff = row.trialEndsAtMs - nowMs;
  if (row.subscriptionStatus === 'expired' || diff <= 0) return 'Expirado';
  const totalSec = Math.floor(diff / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} rest.`;
}

function getEffectiveStatus(row: AdminUserRow, nowMs: number): AdminUserRow['subscriptionStatus'] {
  if (row.subscriptionStatus === 'active') return 'active';
  if (row.subscriptionStatus === 'expired' || row.trialEndsAtMs <= nowMs) return 'expired';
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
      const [u, p] = await Promise.all([listAllUsers(), listAllPayments()]);
      setUsers(u);
      setPayments(p);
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

  const handleActivate = (u: AdminUserRow) =>
    void runAction(
      `act-${u.uid}`,
      async () => {
        await adminActivateUserPlan(u.uid);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'active',
                  subscriptionPlan: 'monthly_1200_mzn',
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Plano mensal de ${u.email || u.displayName} ativado.`
    );

  const handleResetTrial = (u: AdminUserRow) =>
    void runAction(
      `tri-${u.uid}`,
      async () => {
        const endsMs = await adminResetTrial(u.uid);
        setUsers((prev) =>
          prev.map((row) =>
            row.uid === u.uid
              ? {
                  ...row,
                  subscriptionStatus: 'trial',
                  subscriptionPlan: 'trial_40m',
                  trialStartedAtMs: Date.now(),
                  trialEndsAtMs: endsMs,
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Novo teste de 40 min liberado para ${u.email || u.displayName}.`
    );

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
        await adminConfirmPaymentAndActivate(p.ownerId, p.id);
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
                  updatedAtMs: Date.now(),
                }
              : row
          )
        );
      },
      `Pagamento ${p.reference} confirmado e conta ativada.`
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
          <div className="text-[11px] text-[#73849b] mt-1">1.200 MT/mês</div>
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
                          {u.subscriptionPlan === 'monthly_1200_mzn'
                            ? 'Mensal 1.200 MT'
                            : 'Teste 40m'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[#8b9bb0]">
                          {formatTrialRemaining(u, nowMs)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[#73849b]">
                          {formatDateTime(u.trialStartedAtMs)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {u.subscriptionStatus !== 'active' && (
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleActivate(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#10261b] hover:bg-[#163827] border border-[#1f5c3a] text-[#86efac] rounded-md disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Ativar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => handleResetTrial(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#161d27] hover:bg-[#1e2736] border border-[#2a384c] text-[#93c5fd] rounded-md disabled:opacity-50 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>+40m</span>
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
    </div>
  );
}
