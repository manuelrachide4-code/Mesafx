import { FormEvent, useEffect, useState } from 'react';
import { Clock, LogOut, Smartphone, X } from 'lucide-react';
import { SUBSCRIPTION_PRICE_MZN } from '../engine/constants';
import { isAdminEmail } from '../services/adminService';
import {
  AppPublicConfig,
  DEFAULT_APP_PUBLIC_CONFIG,
  fetchAppPublicConfig,
} from '../services/configService';
import { recordMpesaPayment } from '../services/userService';
import { UserProfileDoc } from '../types/forex';

interface PaywallViewProps {
  profile: UserProfileDoc;
  remainingMs: number;
  locked: boolean;
  onClose?: () => void;
  onSignOut: () => void;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PaywallView({
  profile,
  remainingMs,
  locked,
  onClose,
  onSignOut,
}: PaywallViewProps) {
  const [phone, setPhone] = useState('25884');
  const [submitting, setSubmitting] = useState(false);
  const [mpesaConfigured, setMpesaConfigured] = useState<boolean | null>(null);
  const [publicCfg, setPublicCfg] = useState<AppPublicConfig>({
    ...DEFAULT_APP_PUBLIC_CONFIG,
  });
  const [error, setError] = useState<string | null>(null);
  const [paymentResult, setPaymentResult] = useState<{
    reference: string;
    phone: string;
    amount: number;
    status: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch('/api/mpesa/status')
        .then((r) => r.json())
        .then((d: { configured?: boolean }) => Boolean(d.configured))
        .catch(() => false),
      fetchAppPublicConfig(),
    ]).then(([configured, cfg]) => {
      if (!active) return;
      setMpesaConfigured(configured);
      setPublicCfg(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const activePrice = publicCfg.priceMzn || SUBSCRIPTION_PRICE_MZN;
  const whatsappDigits = publicCfg.supportWhatsApp.replace(/[^0-9]/g, '');

  const handlePay = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPaymentResult(null);

    const digits = phone.replace(/[\s+\-()]/g, '');
    const normalized =
      digits.length === 9 && /^(84|85)/.test(digits) ? `258${digits}` : digits;

    if (!/^258(84|85)[0-9]{7}$/.test(normalized)) {
      setError('Digite um número Vodacom M-Pesa válido (ex.: 258841234567).');
      return;
    }

    setSubmitting(true);
    try {
      // If automatic gateway is unavailable on this domain and admin set a manual M-Pesa number in Firestore,
      // record a clean pending request so the admin can confirm & activate from Admin -> Pagamentos.
      if (mpesaConfigured === false && publicCfg.mpesaManualNumber) {
        const uidTag = profile.uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USR';
        const refId = `MESAFX-${uidTag}-${Date.now().toString(36).toUpperCase()}`;
        await recordMpesaPayment(profile.uid, {
          reference: refId,
          phone: normalized,
          status: 'pending',
          providerId: 'manual_mpesa',
        });
        setPaymentResult({
          reference: refId,
          phone: normalized,
          amount: activePrice,
          status: 'aguarda confirmação do administrador',
        });
        return;
      }

      const resp = await fetch('/api/mpesa/create-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalized,
          userId: profile.uid,
        }),
      });
      const data = (await resp.json()) as {
        payment?: Record<string, unknown>;
        reference?: string;
        amount?: number;
        phone?: string;
        error?: string;
      };

      const refId = data.reference || `MESAFX-${Date.now().toString(36).toUpperCase()}`;

      if (!resp.ok) {
        setError(data.error || 'Não foi possível iniciar o pagamento M-Pesa.');
        void recordMpesaPayment(profile.uid, {
          reference: refId,
          phone: normalized,
          status: 'failed',
        }).catch(() => undefined);
        return;
      }

      const rawStatus =
        typeof data.payment?.status === 'string' ? data.payment.status : 'pendente';
      const providerId =
        typeof data.payment?.id === 'string'
          ? data.payment.id
          : typeof data.payment?.transaction_id === 'string'
          ? data.payment.transaction_id
          : '';

      await recordMpesaPayment(profile.uid, {
        reference: refId,
        phone: normalized,
        status: 'pending',
        providerId,
      }).catch(() => undefined);

      setPaymentResult({
        reference: refId,
        phone: normalized,
        amount: data.amount ?? SUBSCRIPTION_PRICE_MZN,
        status: rawStatus,
      });
    } catch {
      setError('Erro de ligação ao servidor de pagamentos.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0b0f14]/92 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-[460px] bg-[#11161e] border border-[#293546] rounded-md overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#202a38] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-bold text-[#e5ebf3]">
              {locked ? 'Teste de 40 minutos terminado' : 'Ativar assinatura MesaFX'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#8b9bb0]">
              <span>{profile.email}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {locked ? '00:00' : formatCountdown(remainingMs)}
              </span>
            </div>
          </div>

          {!locked && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela de pagamento"
              className="p-1.5 text-[#8b9bb0] hover:text-[#e5ebf3] rounded-md cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <div className="pb-5 border-b border-[#202a38] flex items-baseline justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[#e5ebf3]">Acesso completo MesaFX</div>
              <div className="text-xs text-[#8b9bb0] mt-1">
                Sinais em tempo real · Moedas e indicadores livres · Análise IA
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-mono text-2xl font-bold tabular-nums text-[#e5ebf3]">
                {activePrice.toLocaleString('pt-PT')} MT
              </div>
              <div className="text-[11px] text-[#8b9bb0]">mensal</div>
            </div>
          </div>

          {publicCfg.paymentNotice && (
            <div className="px-3.5 py-2.5 bg-[#132238] border border-[#2a4a73] rounded-md text-xs text-[#bfdbfe] leading-relaxed">
              {publicCfg.paymentNotice}
            </div>
          )}

          {mpesaConfigured === false && (
            <div className="px-3.5 py-2.5 bg-[#261c0b] border border-[#78350f] rounded-md text-xs text-[#fcd34d] leading-relaxed space-y-1.5">
              {publicCfg.mpesaManualNumber ? (
                <>
                  <div className="font-semibold">Transferência M-Pesa manual</div>
                  <p>
                    Envie{' '}
                    <span className="font-mono font-semibold">
                      {activePrice.toLocaleString('pt-PT')} MT
                    </span>{' '}
                    para{' '}
                    <span className="font-mono font-semibold">{publicCfg.mpesaManualNumber}</span>{' '}
                    e registe abaixo o seu número para confirmação.
                  </p>
                </>
              ) : isAdminEmail(profile.email) ? (
                <p>
                  Configure <span className="font-mono">MPESA_API_KEY</span> em{' '}
                  <span className="font-semibold">
                    Vercel → Settings → Environment Variables + Redeploy
                  </span>{' '}
                  ou defina um número M-Pesa manual em{' '}
                  <span className="font-semibold">Admin → Configurações</span>.
                </p>
              ) : (
                <p>
                  O pagamento automático por M-Pesa está temporariamente indisponível. Contacte o
                  suporte ou tente novamente mais tarde.
                </p>
              )}
              {whatsappDigits.length >= 8 && (
                <a
                  href={`https://wa.me/${whatsappDigits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold text-[#86efac] hover:underline"
                >
                  Enviar comprovativo no WhatsApp
                </a>
              )}
            </div>
          )}

          <form onSubmit={(e) => void handlePay(e)} className="space-y-4">
            <div>
              <label
                htmlFor="mpesa-phone"
                className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
              >
                Número Vodacom M-Pesa
              </label>
              <div className="relative">
                <Smartphone className="w-4 h-4 text-[#64748b] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="mpesa-phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="258841234567"
                  className="w-full h-11 bg-[#0b0f14] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md pl-10 pr-3.5 font-mono text-sm text-[#e5ebf3] tabular-nums"
                />
              </div>
              <p className="text-[11px] text-[#8b9bb0] mt-1.5">
                Prefixos aceites: 25884 ou 25885. Confirme o pedido no ecrã do seu telemóvel.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 bg-[#2a1416] border border-[#7f1d1d] rounded-md text-xs text-[#fca5a5]"
              >
                {error}
              </div>
            )}

            {paymentResult && (
              <div
                role="status"
                className="px-4 py-3 bg-[#11241a] border border-[#166534] rounded-md text-xs text-[#86efac] space-y-1"
              >
                <div className="font-semibold text-[#4ade80]">
                  Pedido M-Pesa enviado ({paymentResult.amount} MT)
                </div>
                <div className="font-mono tabular-nums text-[#bbf7d0]">
                  Ref.: {paymentResult.reference} · {paymentResult.phone}
                </div>
                <div className="text-[#86efac]">
                  Estado do gateway: {paymentResult.status}. Confirme com o seu PIN M-Pesa.
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (mpesaConfigured === false && !publicCfg.mpesaManualNumber)}
              className="w-full h-11 bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? 'A registar pedido...'
                : mpesaConfigured === false && publicCfg.mpesaManualNumber
                ? `Registar pagamento manual (${activePrice.toLocaleString('pt-PT')} MT)`
                : `Pagar ${activePrice.toLocaleString('pt-PT')} MT com M-Pesa`}
            </button>
          </form>

          <div className="pt-3 border-t border-[#202a38] flex items-center justify-between text-xs text-[#8b9bb0]">
            <span>Pagamento processado via M-Pesa</span>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 text-[#c8d3e1] hover:text-white cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair da conta</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
