import { FormEvent, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Eye, EyeOff } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

const LOGIN_VISUAL_SRC = '/src/assets/images/mesafx_login_visual_1797755098229.jpg';

function mapAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code.includes('unauthorized-domain')) {
    return `O domínio "${host}" ainda não está autorizado no Firebase. Adicione-o em Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code.includes('popup-blocked')) {
    return 'O navegador bloqueou a janela do Google. Permita pop-ups para este site e tente novamente.';
  }
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) {
    return 'Janela de login com Google fechada antes de concluir.';
  }
  if (code.includes('account-exists-with-different-credential')) {
    return 'Este email já está associado a outro método de login.';
  }
  if (code.includes('network-request-failed')) {
    return 'Falha de ligação ao Firebase. Verifique a sua internet e tente novamente.';
  }
  if (code.includes('user-disabled')) {
    return 'Esta conta foi desativada.';
  }
  if (code.includes('invalid-credential') || code.includes('wrong-password')) {
    return 'Email ou palavra-passe incorretos.';
  }
  if (code.includes('user-not-found')) {
    return 'Conta não encontrada. Crie uma conta para começar o teste de 40 min.';
  }
  if (code.includes('email-already-in-use')) {
    return 'Este email já está registado. Use o separador Entrar.';
  }
  if (code.includes('weak-password')) {
    return 'A palavra-passe precisa de pelo menos 6 caracteres.';
  }
  if (code.includes('invalid-email')) {
    return 'Formato de email inválido.';
  }
  if (code.includes('operation-not-allowed')) {
    return 'Método desativado no Firebase. Ative Email/Password ou Google em Firebase Console → Authentication → Sign-in method.';
  }
  if (code.includes('too-many-requests')) {
    return 'Muitas tentativas. Aguarde alguns instantes e tente novamente.';
  }
  return code
    ? `Não foi possível autenticar (${code}).`
    : 'Não foi possível autenticar. Verifique os dados e tente novamente.';
}

export function AuthView() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError('Preencha o email e a palavra-passe.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        const name = displayName.trim();
        if (name) {
          await updateProfile(cred.user, { displayName: name.slice(0, 80) });
        }
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#0b0f14] text-[#e5ebf3]">
      {/* Left Institutional Visual Column */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden border-r border-[#202a38] flex-col justify-between p-12">
        <img
          src={LOGIN_VISUAL_SRC}
          alt="Mesa de operações Forex institucional"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#0b0f14] via-[#0b0f14]/65 to-[#0b0f14]/35"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center justify-between">
          <span className="font-display text-2xl font-bold tracking-tight text-white">
            MesaFX
          </span>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <h1 className="font-display text-4xl font-bold leading-tight text-white text-balance">
            Sinais de Forex em tempo real com leitura técnica por IA.
          </h1>
          <div className="space-y-2 text-sm text-[#c8d3e1] leading-relaxed">
            <p>Escolha qualquer par de moedas, incluindo MZN, ZAR, Majors, Ouro e Cripto.</p>
            <p>Personalize indicadores, períodos e perfis de entrada para as suas operações.</p>
            <p>Teste completo de 40 minutos grátis. Após o teste, 1.200 MT/mês via M-Pesa.</p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-3 text-xs text-[#8b9bb0]">
          <span>Dados FastForex</span>
          <span aria-hidden="true">·</span>
          <span>Análise IA</span>
          <span aria-hidden="true">·</span>
          <span>Pagamento M-Pesa</span>
        </div>
      </div>

      {/* Right Authentication Form Column */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-[420px] space-y-7">
          <div className="lg:hidden">
            <span className="font-display text-2xl font-bold tracking-tight text-white">
              MesaFX
            </span>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold text-[#e5ebf3]">
              {mode === 'login' ? 'Entrar na sua conta' : 'Criar conta gratuita'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#8b9bb0]">
              <span>40 min de teste grátis</span>
              <span aria-hidden="true">·</span>
              <span>Depois 1.200 MT/mês via M-Pesa</span>
            </div>
          </div>

          {/* Segmented Mode Control */}
          <div className="grid grid-cols-2 gap-1 bg-[#11161e] border border-[#202a38] rounded-md p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#1f2b3d] text-[#e5ebf3]'
                  : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-[#1f2b3d] text-[#e5ebf3]'
                  : 'text-[#8b9bb0] hover:text-[#e5ebf3]'
              }`}
            >
              Criar conta
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
                >
                  Nome completo
                </label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Seu nome"
                  className="w-full h-11 bg-[#11161e] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3.5 text-sm text-[#e5ebf3] placeholder:text-[#64748b]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
              >
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                className="w-full h-11 bg-[#11161e] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md px-3.5 text-sm text-[#e5ebf3] placeholder:text-[#64748b]"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[#c8d3e1] mb-1.5"
              >
                Palavra-passe
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full h-11 bg-[#11161e] border border-[#293546] focus:border-[#3b82f6] focus:outline-none rounded-md pl-3.5 pr-11 text-sm text-[#e5ebf3] placeholder:text-[#64748b]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
                  className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#8b9bb0] hover:text-[#e5ebf3] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 bg-[#2a1416] border border-[#7f1d1d] rounded-md text-xs text-[#fca5a5] leading-relaxed"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full h-11 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {loading
                ? 'A processar...'
                : mode === 'register'
                ? 'Começar teste de 40 min'
                : 'Entrar na MesaFX'}
            </button>
          </form>

          <div className="flex items-center gap-3 text-xs text-[#64748b]">
            <div className="h-px flex-1 bg-[#202a38]" />
            <span>ou</span>
            <div className="h-px flex-1 bg-[#202a38]" />
          </div>

          <button
            type="button"
            disabled={loading || googleLoading}
            onClick={() => void handleGoogleSignIn()}
            className="w-full h-11 bg-[#11161e] hover:bg-[#18202c] border border-[#293546] disabled:opacity-50 text-[#e5ebf3] text-sm font-medium rounded-md transition-colors flex items-center justify-center gap-3 cursor-pointer whitespace-nowrap"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M12 10.2v3.9h5.4c-.2 1.2-.9 2.2-1.9 2.9l3.1 2.4c1.8-1.7 2.9-4.1 2.9-7 0-.7-.1-1.4-.2-2H12z"
              />
              <path
                fill="#34A853"
                d="M12 21c2.6 0 4.8-.9 6.4-2.4l-3.1-2.4c-.9.6-2 1-3.3 1-2.5 0-4.7-1.7-5.5-4H3.3v2.5C4.9 18.9 8.2 21 12 21z"
              />
              <path
                fill="#FBBC05"
                d="M6.5 13.2c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.1H3.3C2.6 8.4 2.2 9.8 2.2 11.4s.4 3 1.1 4.3l3.2-2.5z"
              />
              <path
                fill="#4285F4"
                d="M12 5.6c1.4 0 2.7.5 3.7 1.4l2.8-2.8C16.8 2.6 14.6 1.8 12 1.8 8.2 1.8 4.9 3.9 3.3 7.1l3.2 2.5c.8-2.3 3-4 5.5-4z"
              />
            </svg>
            <span>{googleLoading ? 'A ligar ao Google...' : 'Continuar com Google'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
