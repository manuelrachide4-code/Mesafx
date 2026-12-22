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
const REMEMBERED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const MAX_SESSIONS = 5000;

export type DerivSessionMode = 'oauth' | 'pat';

export interface DerivSessionData {
  accessToken: string;
  appId?: string;
  mode: DerivSessionMode;
  remembered: boolean;
}

interface PendingDerivState {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface DerivSessionEntry extends DerivSessionData {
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

export function isAllowedDerivOrigin(
  originHeader: string | undefined,
  hostHeader?: string | undefined
): boolean {
  if (!originHeader) return false;
  if (originHeader === getDerivExpectedOrigin()) return true;
  if (hostHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (originHost && originHost === hostHeader.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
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

function getCookieSecretKey(): Buffer | null {
  const raw = (
    process.env['DERIV_SESSION_SECRET'] ||
    process.env['DERIV_CLIENT_SECRET'] ||
    ''
  ).trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update(`mesafx-deriv:${raw}`, 'utf8').digest();
}

export function hasDerivCookieSecret(): boolean {
  return getCookieSecretKey() !== null;
}

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + '='.repeat(4 - pad) : normalized, 'base64');
}

function sealCookiePayload(payload: Record<string, unknown>): string | null {
  const key = getCookieSecretKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(enc)}`;
}

function unsealCookiePayload(token: string | undefined): Record<string, unknown> | null {
  if (!token || !token.startsWith('v1.')) return null;
  const key = getCookieSecretKey();
  if (!key) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = base64UrlDecode(parts[1]);
    const tag = base64UrlDecode(parts[2]);
    const enc = base64UrlDecode(parts[3]);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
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
  cookieValue: string;
  codeChallenge: string;
} {
  const now = Date.now();
  const state = crypto.randomBytes(24).toString('hex');
  const { codeVerifier, codeChallenge } = generatePkcePair();

  const sealed = sealCookiePayload({
    s: state,
    v: codeVerifier,
    e: now + STATE_TTL_MS,
  });
  if (sealed) {
    return { state, cookieValue: sealed, codeChallenge };
  }

  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, cookieValue: nonce, codeChallenge };
}

export function consumeDerivOAuthState(
  incomingState: string | undefined,
  cookieValue: string | undefined
): string | null {
  if (!incomingState || !cookieValue) return null;

  if (cookieValue.startsWith('v1.')) {
    const data = unsealCookiePayload(cookieValue);
    if (!data) return null;
    const expectedState = typeof data.s === 'string' ? data.s : '';
    const codeVerifier = typeof data.v === 'string' ? data.v : '';
    const exp = typeof data.e === 'number' ? data.e : 0;
    if (!expectedState || !codeVerifier || exp <= Date.now()) return null;
    const a = Buffer.from(expectedState, 'utf8');
    const b = Buffer.from(incomingState, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return codeVerifier;
  }

  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieValue), 'utf8');
  if (expected.length !== actual.length) return null;
  if (!crypto.timingSafeEqual(expected, actual)) return null;

  return entry.codeVerifier;
}

export function issueDerivSessionCookieValue(
  accessToken: string,
  options?: { appId?: string; mode?: DerivSessionMode; remember?: boolean }
): { value: string; maxAgeMs: number } {
  const now = Date.now();
  const mode: DerivSessionMode = options?.mode === 'pat' ? 'pat' : 'oauth';
  const cleanAppId = (options?.appId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const remembered = Boolean(options?.remember);
  const maxAgeMs = remembered ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;

  const payload: Record<string, unknown> = {
    t: accessToken,
    m: mode,
    r: remembered ? 1 : 0,
    e: now + maxAgeMs,
  };
  if (cleanAppId) {
    payload.a = cleanAppId;
  }

  const sealed = sealCookiePayload(payload);
  if (sealed) {
    return { value: sealed, maxAgeMs };
  }

  const sessionId = crypto.randomBytes(32).toString('hex');
  for (const [k, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, {
    accessToken,
    appId: cleanAppId || undefined,
    mode,
    remembered,
    expiresAt: now + maxAgeMs,
  });
  return { value: sessionId, maxAgeMs };
}

export function getDerivSessionData(cookieValue: string | undefined): DerivSessionData | null {
  if (!cookieValue) return null;

  if (cookieValue.startsWith('v1.')) {
    const data = unsealCookiePayload(cookieValue);
    if (!data) return null;
    const token = typeof data.t === 'string' ? data.t : '';
    const exp = typeof data.e === 'number' ? data.e : 0;
    if (!token || exp <= Date.now()) return null;
    const mode: DerivSessionMode = data.m === 'pat' ? 'pat' : 'oauth';
    const appId = typeof data.a === 'string' && data.a ? data.a : undefined;
    const remembered = data.r === 1 || data.r === true;
    return { accessToken: token, appId, mode, remembered };
  }

  const entry = sessions.get(cookieValue);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(cookieValue);
    return null;
  }
  return {
    accessToken: entry.accessToken,
    appId: entry.appId,
    mode: entry.mode,
    remembered: entry.remembered,
  };
}

export function getDerivSessionToken(cookieValue: string | undefined): string | null {
  return getDerivSessionData(cookieValue)?.accessToken ?? null;
}

export function deleteDerivSession(cookieValue: string | undefined): void {
  if (cookieValue && !cookieValue.startsWith('v1.')) {
    sessions.delete(cookieValue);
  }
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

  const redirectTarget = success
    ? '/?view=deriv&deriv=connected'
    : `/?view=deriv&deriv=error&msg=${encodeURIComponent(
        (errorMessage || 'Falha na autenticação Deriv.').slice(0, 180)
      )}`;
  const safeRedirectJson = JSON.stringify(redirectTarget).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="pt">
  <head><meta charset="utf-8" /><title>Deriv OAuth</title></head>
  <body style="background:#0b0f14;color:#e5ebf3;font-family:system-ui,sans-serif;padding:32px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        var redirectTo = ${safeRedirectJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = redirectTo;
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
