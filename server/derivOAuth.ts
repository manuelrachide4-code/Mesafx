import crypto from 'node:crypto';

export const DERIV_AUTHORIZE_URL = 'https://auth.deriv.com/oauth2/auth';
export const DERIV_TOKEN_URL = 'https://auth.deriv.com/oauth2/token';
export const DERIV_API_BASE = 'https://api.derivws.com';
export const DERIV_OAUTH_SCOPE = 'trade account_manage';
export const DERIV_CALLBACK_PATH = '/auth/deriv/callback';

export const DERIV_STATE_COOKIE = 'deriv_oauth_nonce';
export const DERIV_SESSION_COOKIE = 'deriv_oauth_session';

const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const MAX_SESSIONS = 5000;

interface PendingDerivState {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface DerivSessionEntry {
  accessToken: string;
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __derivPendingStates?: Map<string, PendingDerivState>;
  __derivSessions?: Map<string, DerivSessionEntry>;
};

const pendingStates = (g.__derivPendingStates ??= new Map());
const sessions = (g.__derivSessions ??= new Map());

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || '').trim();
  if (raw && raw !== 'MY_APP_URL') return raw.replace(/\/+$/, '');
  const vercelHost = (
    process.env['VERCEL_PROJECT_PRODUCTION_URL'] ||
    process.env['VERCEL_URL'] ||
    ''
  ).trim();
  if (vercelHost) {
    return `https://${vercelHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }
  return 'http://localhost:3000';
}

export function getDerivExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedDerivOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getDerivExpectedOrigin();
}

export function getDerivRedirectUri(): string {
  return `${getAppUrl()}${DERIV_CALLBACK_PATH}`;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = crypto.randomBytes(64);
  let codeVerifier = '';
  for (let i = 0; i < bytes.length; i += 1) {
    codeVerifier += charset[bytes[i] % charset.length];
  }
  const digest = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest();
  const codeChallenge = base64UrlEncode(digest);
  return { codeVerifier, codeChallenge };
}

export function createDerivOAuthStart(): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const { codeVerifier, codeChallenge } = generatePkcePair();

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeDerivOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): string | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length) return null;
  if (!crypto.timingSafeEqual(expected, actual)) return null;

  return entry.codeVerifier;
}

export function saveDerivSession(sessionId: string, accessToken: string): void {
  const now = Date.now();
  for (const [k, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, { accessToken, expiresAt: now + SESSION_TTL_MS });
}

export function getDerivSessionToken(sessionId: string | undefined): string | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.accessToken;
}

export function deleteDerivSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderDerivCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'DERIV_OAUTH_SUCCESS' }
    : {
        type: 'DERIV_OAUTH_ERROR',
        error: (errorMessage || 'Falha na autenticação Deriv.').slice(0, 200),
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Deriv ligada com sucesso. Esta janela será fechada automaticamente.'
    : 'Não foi possível ligar à Deriv. Pode fechar esta janela e tentar novamente.';

  return `<!doctype html>
<html lang="pt">
  <head><meta charset="utf-8" /><title>Deriv OAuth</title></head>
  <body style="background:#0b0f14;color:#e5ebf3;font-family:system-ui,sans-serif;padding:32px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
