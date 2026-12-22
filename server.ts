import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DERIV_API_BASE,
  DERIV_AUTHORIZE_URL,
  DERIV_OAUTH_SCOPE,
  DERIV_SESSION_COOKIE,
  DERIV_STATE_COOKIE,
  DERIV_TOKEN_URL,
  consumeDerivOAuthState,
  createDerivOAuthStart,
  deleteDerivSession,
  getDerivRedirectUri,
  getDerivSessionData,
  hasDerivCookieSecret,
  isAllowedDerivOrigin,
  issueDerivSessionCookieValue,
  parseCookies,
  renderDerivCallbackHtml,
} from './server/derivOAuth.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const FASTFOREX_BASE = 'https://api.fastforex.io';
const QUOTE_CACHE_TTL_MS = 10_000;
const SERIES_CACHE_TTL_MS = 10 * 60 * 1000;

const DEFAULT_PAIRS = [
  'EUR/USD',
  'GBP/USD',
  'USD/JPY',
  'USD/CHF',
  'AUD/USD',
  'USD/CAD',
  'EUR/JPY',
] as const;

const PAIR_REGEX = /^[A-Z]{3}\/[A-Z]{3}$/;
const MAX_PAIRS_PER_REQUEST = 20;
const SUBSCRIPTION_PRICE_MZN = 1200;
const DEFAULT_MPESA_ENDPOINT =
  'https://ek23jee4.us-east.insforge.app/functions/mpesa-create-payment';
const MPESA_PHONE_REGEX = /^258(84|85)[0-9]{7}$/;

type AllowedPair = string;

interface QuotesPayload {
  source: 'fastforex' | 'unconfigured' | 'error';
  configured: boolean;
  updatedAt: number;
  quotes: Partial<Record<AllowedPair, number>>;
  message?: string;
}

interface SeriesPoint {
  date: string;
  close: number;
}

interface SeriesPayload {
  source: 'fastforex' | 'unconfigured' | 'error';
  configured: boolean;
  pair: AllowedPair;
  points: SeriesPoint[];
  updatedAt: number;
  message?: string;
}

interface AllSeriesPayload {
  source: 'fastforex' | 'unconfigured' | 'error';
  configured: boolean;
  series: Partial<Record<AllowedPair, SeriesPoint[]>>;
  updatedAt: number;
  message?: string;
}

const quotesCache = new Map<string, { expiresAt: number; data: QuotesPayload }>();
const seriesCache = new Map<string, { expiresAt: number; data: SeriesPayload }>();
const allSeriesCache = new Map<string, { expiresAt: number; data: AllSeriesPayload }>();

function getApiKey(): string {
  return (process.env.FASTFOREX_API_KEY || '').trim();
}

function getMpesaApiKey(): string {
  return (process.env.MPESA_API_KEY || '').trim();
}

function getMpesaEndpoint(): string {
  const configured = (process.env.MPESA_ENDPOINT || '').trim();
  if (!configured) return DEFAULT_MPESA_ENDPOINT;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== 'https:') return DEFAULT_MPESA_ENDPOINT;
    if (parsed.hostname !== 'ek23jee4.us-east.insforge.app') return DEFAULT_MPESA_ENDPOINT;
    return parsed.toString();
  } catch {
    return DEFAULT_MPESA_ENDPOINT;
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const MAX_IMAGE_BASE64_CHARS = 8_000_000; // ~6MB binary image

function isAllowedPair(raw: unknown): raw is AllowedPair {
  return typeof raw === 'string' && PAIR_REGEX.test(raw.trim().toUpperCase());
}

function normalizePair(raw: string): string {
  return raw.trim().toUpperCase();
}

function parsePairsParam(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return [...DEFAULT_PAIRS];
  }
  const unique = new Set<string>();
  for (const part of raw.split(',')) {
    const clean = normalizePair(part);
    if (PAIR_REGEX.test(clean)) {
      unique.add(clean);
      if (unique.size >= MAX_PAIRS_PER_REQUEST) break;
    }
  }
  return unique.size > 0 ? Array.from(unique) : [...DEFAULT_PAIRS];
}

function getDecimalsForPair(pair: string): number {
  const [, quote] = pair.split('/');
  if (quote === 'JPY') return 3;
  if (quote === 'MZN' || quote === 'ZAR' || quote === 'BRL' || quote === 'MXN') return 4;
  if (pair.startsWith('XAU/') || pair.startsWith('XAG/') || pair.startsWith('BTC/')) return 2;
  return 5;
}

function parseDays(raw: unknown, fallback = 180): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(7, Math.min(365, Math.floor(n)));
}

function convertUsdResultsToDynamicPairs(
  results: Record<string, unknown>,
  pairs: string[]
): Partial<Record<AllowedPair, number>> {
  const getRateFromUsd = (code: string): number | null => {
    if (code === 'USD') return 1;
    const v = results[code];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  };

  const out: Partial<Record<AllowedPair, number>> = {};
  for (const pair of pairs) {
    const [base, quote] = pair.split('/');
    const basePerUsd = getRateFromUsd(base);
    const quotePerUsd = getRateFromUsd(quote);
    if (basePerUsd && quotePerUsd) {
      const rate = quotePerUsd / basePerUsd;
      out[pair] = Number(rate.toFixed(getDecimalsForPair(pair)));
    }
  }
  return out;
}

async function fetchPairSeriesRaw(
  pair: AllowedPair,
  days: number,
  apiKey: string
): Promise<SeriesPoint[]> {
  const [fromCurrency, toCurrency] = pair.split('/');
  const end = new Date();
  const safeDays = Math.max(7, Math.min(days, 365));
  const start = new Date(end.getTime() - safeDays * 24 * 60 * 60 * 1000);
  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);

  const url = new URL('/time-series', FASTFOREX_BASE);
  url.searchParams.set('from', fromCurrency);
  url.searchParams.set('to', toCurrency);
  url.searchParams.set('start', fmtDate(start));
  url.searchParams.set('end', fmtDate(end));
  url.searchParams.set('interval', 'P1D');

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    let reason = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody?.error) {
        reason = `HTTP ${response.status}: ${String(errBody.error).slice(0, 120)}`;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(reason);
  }

  const body = (await response.json()) as {
    results?: Record<string, Record<string, number> | number>;
  };

  const results = body.results ?? {};
  const points: SeriesPoint[] = [];

  // Format A: results[toCurrency][YYYY-MM-DD] = rate
  const byCurrency = results[toCurrency];
  if (byCurrency && typeof byCurrency === 'object' && !Array.isArray(byCurrency)) {
    for (const [date, val] of Object.entries(byCurrency)) {
      if (/^\d{4}-\d{2}-\d{2}/.test(date) && typeof val === 'number' && Number.isFinite(val) && val > 0) {
        points.push({ date: date.slice(0, 10), close: val });
      }
    }
  }

  // Format B: results[YYYY-MM-DD][toCurrency] = rate
  if (points.length === 0) {
    for (const [date, entry] of Object.entries(results)) {
      if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const val = entry[toCurrency];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          points.push({ date: date.slice(0, 10), close: val });
        }
      }
    }
  }

  return points.sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchPairSeries(
  pair: AllowedPair,
  days: number,
  apiKey: string
): Promise<SeriesPoint[]> {
  try {
    return await fetchPairSeriesRaw(pair, days, apiKey);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    // FastForex trial accounts cap historical queries at 14 days
    if (days > 13 && (msg.includes('14 days') || msg.toLowerCase().includes('trial'))) {
      return fetchPairSeriesRaw(pair, 13, apiKey);
    }
    throw err;
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const smallJsonParser = express.json({ limit: '64kb' });
app.use((req, res, next) => {
  if (req.path === '/api/ai/analyze-chart') {
    next();
    return;
  }
  smallJsonParser(req, res, next);
});

const DERIV_ACCOUNT_ID_REGEX = /^[a-zA-Z0-9_\-]{3,40}$/;

function getDerivClientId(): string {
  return (process.env['DERIV_CLIENT_ID'] || '').trim();
}

function getDerivClientSecret(): string {
  return (process.env['DERIV_CLIENT_SECRET'] || '').trim();
}

function derivCookieBase() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
  };
}

app.get('/api/server-time', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ nowMs: Date.now() });
});

app.get('/api/deriv/config', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    oauthConfigured: getDerivClientId().length > 0,
    statelessReady: hasDerivCookieSecret(),
    redirectUri: getDerivRedirectUri(),
    scope: DERIV_OAUTH_SCOPE,
  });
});

app.get('/api/deriv/status', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const cookies = parseCookies(req.headers.cookie);
  const session = getDerivSessionData(cookies[DERIV_SESSION_COOKIE]);
  if (!session) {
    res.json({ connected: false, mode: null, appId: null, remembered: false });
    return;
  }
  res.json({
    connected: true,
    mode: session.mode,
    appId: session.appId ?? null,
    remembered: session.remembered,
  });
});

app.get('/api/deriv/oauth/url', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientId = getDerivClientId();
  if (!clientId) {
    res.status(503).json({
      error: 'DERIV_CLIENT_ID não configurado em Secrets / Vercel Environment Variables.',
    });
    return;
  }

  const { state, cookieValue, codeChallenge } = createDerivOAuthStart();
  const redirectUri = getDerivRedirectUri();
  const authUrl = new URL(DERIV_AUTHORIZE_URL);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', DERIV_OAUTH_SCOPE);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  res.cookie(DERIV_STATE_COOKIE, cookieValue, {
    ...derivCookieBase(),
    path: '/auth/deriv/callback',
    maxAge: 10 * 60 * 1000,
  });

  res.json({ url: authUrl.toString() });
});

app.get(['/auth/deriv/callback', '/auth/deriv/callback/'], async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const cookies = parseCookies(req.headers.cookie);
  const cookieNonce = cookies[DERIV_STATE_COOKIE];

  res.clearCookie(DERIV_STATE_COOKIE, {
    ...derivCookieBase(),
    path: '/auth/deriv/callback',
  });

  const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
  const oauthErrorDesc =
    typeof req.query.error_description === 'string' ? req.query.error_description : '';
  if (oauthError) {
    res
      .status(400)
      .type('html')
      .send(
        renderDerivCallbackHtml(
          false,
          oauthErrorDesc || `Autorização recusada pela Deriv (${oauthError}).`
        )
      );
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
  const codeVerifier = consumeDerivOAuthState(state, cookieNonce);
  if (!code || !codeVerifier) {
    res
      .status(400)
      .type('html')
      .send(
        renderDerivCallbackHtml(false, 'Sessão OAuth inválida ou expirada. Tente novamente.')
      );
    return;
  }

  const clientId = getDerivClientId();
  if (!clientId) {
    res
      .status(500)
      .type('html')
      .send(renderDerivCallbackHtml(false, 'DERIV_CLIENT_ID não configurado no servidor.'));
    return;
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    redirect_uri: getDerivRedirectUri(),
    code_verifier: codeVerifier,
  });
  const clientSecret = getDerivClientSecret();
  if (clientSecret) {
    form.set('client_secret', clientSecret);
  }

  try {
    const tokenResp = await fetch(DERIV_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });

    const tokenRaw = await tokenResp.text();
    let tokenJson: Record<string, unknown> = {};
    try {
      tokenJson = JSON.parse(tokenRaw) as Record<string, unknown>;
    } catch {
      tokenJson = {};
    }

    if (!tokenResp.ok || typeof tokenJson.access_token !== 'string' || !tokenJson.access_token) {
      const reason =
        typeof tokenJson.error_description === 'string'
          ? tokenJson.error_description
          : typeof tokenJson.error === 'string'
          ? tokenJson.error
          : `HTTP ${tokenResp.status}`;
      res
        .status(400)
        .type('html')
        .send(renderDerivCallbackHtml(false, `Falha ao obter token da Deriv: ${reason}`));
      return;
    }

    const { value: sessionCookieValue, maxAgeMs } = issueDerivSessionCookieValue(
      tokenJson.access_token,
      { mode: 'oauth', remember: true }
    );

    res.cookie(DERIV_SESSION_COOKIE, sessionCookieValue, {
      ...derivCookieBase(),
      path: '/',
      maxAge: maxAgeMs,
    });

    res.status(200).type('html').send(renderDerivCallbackHtml(true));
  } catch {
    res
      .status(500)
      .type('html')
      .send(renderDerivCallbackHtml(false, 'Erro ao comunicar com auth.deriv.com.'));
  }
});

app.post('/api/deriv/session/pat', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedDerivOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }

  const body = (req.body ?? {}) as { token?: unknown; appId?: unknown; remember?: unknown };
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const appId =
    typeof body.appId === 'string' ? body.appId.trim().replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const remember = body.remember !== false;

  if (!token || token.length < 8 || token.length > 512) {
    res.status(400).json({ error: 'Token API (PAT) inválido.' });
    return;
  }
  if (!appId || appId.length < 2 || appId.length > 128) {
    res.status(400).json({ error: 'Informe um App ID Deriv válido.' });
    return;
  }

  try {
    const resp = await fetch(`${DERIV_API_BASE}/trading/v1/options/accounts`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Deriv-App-ID': appId,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });
    const raw = await resp.text();
    let json: unknown = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }

    if (!resp.ok) {
      res.status(resp.status >= 400 && resp.status < 600 ? resp.status : 502).json(
        json && typeof json === 'object'
          ? json
          : { error: raw.trim().slice(0, 180) || `Erro Deriv (HTTP ${resp.status}).` }
      );
      return;
    }

    const { value: sessionCookieValue, maxAgeMs } = issueDerivSessionCookieValue(token, {
      appId,
      mode: 'pat',
      remember,
    });

    res.cookie(DERIV_SESSION_COOKIE, sessionCookieValue, {
      ...derivCookieBase(),
      path: '/',
      maxAge: maxAgeMs,
    });

    res.json({
      ok: true,
      mode: 'pat',
      appId,
      remembered: remember,
      accountsPayload: json ?? { data: [] },
    });
  } catch {
    res.status(502).json({ error: 'Não foi possível validar o token na Deriv (api.derivws.com).' });
  }
});

app.get('/api/deriv/accounts', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const cookies = parseCookies(req.headers.cookie);
  const session = getDerivSessionData(cookies[DERIV_SESSION_COOKIE]);
  if (!session) {
    res.status(401).json({ error: 'Sessão Deriv expirada. Entre novamente com a Deriv.' });
    return;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.accessToken}`,
    Accept: 'application/json',
  };
  if (session.appId) {
    headers['Deriv-App-ID'] = session.appId;
  }

  try {
    const resp = await fetch(`${DERIV_API_BASE}/trading/v1/options/accounts`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const raw = await resp.text();
    let json: unknown = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    if (!resp.ok) {
      if (resp.status === 401) {
        deleteDerivSession(cookies[DERIV_SESSION_COOKIE]);
        res.clearCookie(DERIV_SESSION_COOKIE, { ...derivCookieBase(), path: '/' });
      }
      res.status(resp.status >= 400 && resp.status < 600 ? resp.status : 500).json(
        json && typeof json === 'object' ? json : { error: `Erro Deriv (HTTP ${resp.status}).` }
      );
      return;
    }
    res.json(json ?? { data: [] });
  } catch {
    res.status(500).json({ error: 'Falha ao consultar contas na Deriv.' });
  }
});

app.post('/api/deriv/accounts/:accountId/otp', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedDerivOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }

  const accountId = typeof req.params.accountId === 'string' ? req.params.accountId.trim() : '';
  if (!DERIV_ACCOUNT_ID_REGEX.test(accountId)) {
    res.status(400).json({ error: 'Identificador de conta Deriv inválido.' });
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const session = getDerivSessionData(cookies[DERIV_SESSION_COOKIE]);
  if (!session) {
    res.status(401).json({ error: 'Sessão Deriv expirada. Entre novamente com a Deriv.' });
    return;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (session.appId) {
    headers['Deriv-App-ID'] = session.appId;
  }

  try {
    const resp = await fetch(
      `${DERIV_API_BASE}/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
      {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15000),
      }
    );
    const raw = await resp.text();
    let json: unknown = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    if (!resp.ok) {
      res.status(resp.status >= 400 && resp.status < 600 ? resp.status : 500).json(
        json && typeof json === 'object' ? json : { error: `Erro OTP Deriv (HTTP ${resp.status}).` }
      );
      return;
    }
    res.json(json ?? {});
  } catch {
    res.status(500).json({ error: 'Falha ao obter OTP WebSocket da Deriv.' });
  }
});

app.post('/api/deriv/logout', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedDerivOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }
  const cookies = parseCookies(req.headers.cookie);
  deleteDerivSession(cookies[DERIV_SESSION_COOKIE]);
  res.clearCookie(DERIV_SESSION_COOKIE, {
    ...derivCookieBase(),
    path: '/',
  });
  res.json({ ok: true });
});

app.get('/api/forex/status', (_req: Request, res: Response) => {
  res.json({
    provider: 'FastForex',
    configured: getApiKey().length > 0,
    pairs: DEFAULT_PAIRS,
  });
});

app.get('/api/forex/quotes', async (req: Request, res: Response) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    res.json({
      source: 'unconfigured',
      configured: false,
      updatedAt: Date.now(),
      quotes: {},
      message: 'Configure FASTFOREX_API_KEY em Secrets.',
    } satisfies QuotesPayload);
    return;
  }

  const pairs = parsePairsParam(req.query.pairs);
  const cacheKey = pairs.slice().sort().join(',');
  const cached = quotesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.data);
    return;
  }

  const neededCodes = new Set<string>();
  for (const pair of pairs) {
    const [base, quote] = pair.split('/');
    if (base !== 'USD') neededCodes.add(base);
    if (quote !== 'USD') neededCodes.add(quote);
  }
  const allCodes = Array.from(neededCodes);
  const NON_FIAT_CODES = new Set([
    'XAU', 'XAG', 'XPT', 'XPD',
    'BTC', 'ETH', 'LTC', 'SOL', 'XRP', 'ADA', 'DOGE', 'BNB', 'DOT', 'AVAX', 'MATIC',
  ]);
  const fiatCodes = allCodes.filter((c) => !NON_FIAT_CODES.has(c));
  const soloCodes = allCodes.filter((c) => NON_FIAT_CODES.has(c));

  const fetchUsdRates = async (codes: string[]): Promise<Record<string, unknown>> => {
    if (codes.length === 0) return {};
    const url = new URL('/fetch-multi', FASTFOREX_BASE);
    url.searchParams.set('from', 'USD');
    url.searchParams.set('to', codes.join(','));
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'X-API-Key': apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const body = (await response.json()) as { results?: Record<string, unknown> };
    return body.results ?? {};
  };

  try {
    const mergedResults: Record<string, unknown> = {};
    let hadRateError = false;
    let lastErrStatus = '';

    const tasks: Array<Promise<void>> = [];

    if (fiatCodes.length > 0) {
      tasks.push(
        (async () => {
          try {
            Object.assign(mergedResults, await fetchUsdRates(fiatCodes));
          } catch (err) {
            hadRateError = true;
            lastErrStatus = err instanceof Error ? err.message : '';
            // Fallback: fetch each fiat code individually in case one custom code is non-fiat
            if (fiatCodes.length > 1 && lastErrStatus === 'HTTP 400') {
              await Promise.allSettled(
                fiatCodes.map(async (code) => {
                  try {
                    Object.assign(mergedResults, await fetchUsdRates([code]));
                  } catch {
                    // Skip unsupported custom code
                  }
                })
              );
            }
          }
        })()
      );
    }

    for (const code of soloCodes) {
      tasks.push(
        (async () => {
          try {
            Object.assign(mergedResults, await fetchUsdRates([code]));
          } catch (err) {
            hadRateError = true;
            lastErrStatus = err instanceof Error ? err.message : '';
          }
        })()
      );
    }

    await Promise.all(tasks);

    const quotes = convertUsdResultsToDynamicPairs(mergedResults, pairs);
    if (Object.keys(quotes).length === 0) {
      res.status(502).json({
        source: 'error',
        configured: true,
        updatedAt: Date.now(),
        quotes: cached?.data.quotes ?? {},
        message: hadRateError
          ? `Erro FastForex (${lastErrStatus || 'resposta inválida'}).`
          : 'Resposta vazia da FastForex para os pares escolhidos.',
      } satisfies QuotesPayload);
      return;
    }

    const payload: QuotesPayload = {
      source: 'fastforex',
      configured: true,
      updatedAt: Date.now(),
      quotes,
    };
    quotesCache.set(cacheKey, {
      expiresAt: Date.now() + QUOTE_CACHE_TTL_MS,
      data: payload,
    });
    res.json(payload);
  } catch {
    res.status(502).json({
      source: 'error',
      configured: true,
      updatedAt: Date.now(),
      quotes: cached?.data.quotes ?? {},
      message: 'Sem ligação à FastForex.',
    } satisfies QuotesPayload);
  }
});

app.get('/api/forex/history', async (req: Request, res: Response) => {
  const pairParam = req.query.pair;
  if (!isAllowedPair(pairParam)) {
    res.status(400).json({ error: 'Par inválido. Use o formato AAA/BBB.' });
    return;
  }
  const normalizedPair = normalizePair(pairParam);

  const days = parseDays(req.query.days, 180);
  const apiKey = getApiKey();
  if (!apiKey) {
    res.json({
      source: 'unconfigured',
      configured: false,
      pair: normalizedPair,
      points: [],
      updatedAt: Date.now(),
      message: 'Configure FASTFOREX_API_KEY em Secrets.',
    } satisfies SeriesPayload);
    return;
  }

  const cacheKey = `${normalizedPair}:${days}`;
  const cached = seriesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.data);
    return;
  }

  try {
    const points = await fetchPairSeries(normalizedPair, days, apiKey);
    const payload: SeriesPayload = {
      source: 'fastforex',
      configured: true,
      pair: normalizedPair,
      points,
      updatedAt: Date.now(),
    };
    seriesCache.set(cacheKey, {
      expiresAt: Date.now() + SERIES_CACHE_TTL_MS,
      data: payload,
    });
    res.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'erro desconhecido';
    res.status(502).json({
      source: 'error',
      configured: true,
      pair: normalizedPair,
      points: [],
      updatedAt: Date.now(),
      message: `Falha ao carregar histórico FastForex (${msg}).`,
    } satisfies SeriesPayload);
  }
});

app.get('/api/forex/all-history', async (req: Request, res: Response) => {
  const days = parseDays(req.query.days, 180);
  const pairs = parsePairsParam(req.query.pairs);
  const apiKey = getApiKey();
  if (!apiKey) {
    res.json({
      source: 'unconfigured',
      configured: false,
      series: {},
      updatedAt: Date.now(),
      message: 'Configure FASTFOREX_API_KEY em Secrets.',
    } satisfies AllSeriesPayload);
    return;
  }

  const cacheKey = `${days}:${pairs.slice().sort().join(',')}`;
  const cached = allSeriesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.data);
    return;
  }

  try {
    const entries = await Promise.all(
      pairs.map(async (pair) => {
        try {
          const pts = await fetchPairSeries(pair, days, apiKey);
          return [pair, pts] as const;
        } catch {
          return [pair, [] as SeriesPoint[]] as const;
        }
      })
    );

    const series: Partial<Record<AllowedPair, SeriesPoint[]>> = {};
    let totalPoints = 0;
    for (const [pair, pts] of entries) {
      if (pts.length > 0) {
        series[pair] = pts;
        totalPoints += pts.length;
      }
    }

    if (totalPoints === 0) {
      res.status(502).json({
        source: 'error',
        configured: true,
        series: {},
        updatedAt: Date.now(),
        message: 'Histórico indisponível na FastForex para estes pares.',
      } satisfies AllSeriesPayload);
      return;
    }

    const payload: AllSeriesPayload = {
      source: 'fastforex',
      configured: true,
      series,
      updatedAt: Date.now(),
    };
    allSeriesCache.set(cacheKey, {
      expiresAt: Date.now() + SERIES_CACHE_TTL_MS,
      data: payload,
    });
    res.json(payload);
  } catch {
    res.status(502).json({
      source: 'error',
      configured: true,
      series: {},
      updatedAt: Date.now(),
      message: 'Falha ao carregar séries da FastForex.',
    } satisfies AllSeriesPayload);
  }
});

app.get('/api/mpesa/status', (_req: Request, res: Response) => {
  res.json({
    provider: 'M-Pesa',
    configured: getMpesaApiKey().length > 0,
    priceMzn: SUBSCRIPTION_PRICE_MZN,
    plan: 'monthly_1200_mzn',
  });
});

app.get('/api/admin/integrations-status', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    host: String(req.headers['x-forwarded-host'] ?? req.headers.host ?? ''),
    integrations: {
      fastforex: getApiKey().length > 0,
      mpesa: getMpesaApiKey().length > 0,
      gemini: (process.env.GEMINI_API_KEY || '').trim().length > 0,
      derivClientId: getDerivClientId().length > 0,
      derivSessionSecret: hasDerivCookieSecret(),
    },
  });
});

app.post('/api/mpesa/create-payment', async (req: Request, res: Response) => {
  const apiKey = getMpesaApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'MPESA_API_KEY não configurada em Secrets. Adicione a chave completa para ativar cobranças M-Pesa reais.',
    });
    return;
  }

  const body = (req.body ?? {}) as { phone?: unknown; userId?: unknown };
  const rawPhone = typeof body.phone === 'string' ? body.phone.replace(/[\s+\-()]/g, '') : '';
  const phone = rawPhone.length === 9 && /^(84|85)/.test(rawPhone) ? `258${rawPhone}` : rawPhone;

  if (!MPESA_PHONE_REGEX.test(phone)) {
    res.status(400).json({
      error: 'Número M-Pesa inválido. Use o formato 25884XXXXXXX ou 25885XXXXXXX.',
    });
    return;
  }

  const rawUid = typeof body.userId === 'string' ? body.userId.replace(/[^a-zA-Z0-9]/g, '') : '';
  const uidTag = rawUid.slice(0, 6).toUpperCase() || 'USR';
  const reference = `MESAFX-${uidTag}-${Date.now().toString(36).toUpperCase()}`;

  try {
    const endpoint = getMpesaEndpoint();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        amount: SUBSCRIPTION_PRICE_MZN,
        phone,
        reference,
      }),
      signal: AbortSignal.timeout(15000),
    });

    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (!response.ok) {
      const errMsg =
        typeof payload.error === 'string'
          ? payload.error.slice(0, 160)
          : typeof payload.message === 'string'
          ? payload.message.slice(0, 160)
          : `Gateway M-Pesa recusou o pedido (HTTP ${response.status}).`;
      res.status(response.status >= 400 && response.status < 600 ? response.status : 502).json({
        error: errMsg,
        reference,
      });
      return;
    }

    res.json({
      payment: payload.payment ?? payload,
      reference,
      amount: SUBSCRIPTION_PRICE_MZN,
      phone,
    });
  } catch {
    res.status(502).json({
      error: 'Não foi possível comunicar com o serviço M-Pesa. Tente novamente.',
      reference,
    });
  }
});

app.post(
  '/api/ai/analyze-chart',
  express.json({ limit: '10mb' }),
  async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada em Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
      pair?: unknown;
      timeframe?: unknown;
      notes?: unknown;
    };

    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase().trim() : '';
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    if (!ALLOWED_IMAGE_MIME.has(rawMime)) {
      res.status(400).json({ error: 'Formato inválido. Use PNG, JPG ou WebP.' });
      return;
    }

    const rawData = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const cleanBase64 = rawData.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    if (
      cleanBase64.length < 100 ||
      cleanBase64.length > MAX_IMAGE_BASE64_CHARS ||
      !/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64)
    ) {
      res.status(400).json({ error: 'Imagem inválida ou maior que 6 MB.' });
      return;
    }

    const pairHint =
      typeof body.pair === 'string' ? body.pair.trim().slice(0, 20) : '';
    const tfHint =
      typeof body.timeframe === 'string' ? body.timeframe.trim().slice(0, 10) : '';
    const notes =
      typeof body.notes === 'string' ? body.notes.trim().slice(0, 280) : '';

    const userPrompt = [
      'Analise este gráfico de Forex/trading.',
      pairHint ? `Par informado: ${pairHint}.` : '',
      tfHint ? `Timeframe informado: ${tfHint}.` : '',
      notes ? `Observação: ${notes}.` : '',
      'Retorne uma decisão objetiva: COMPRA, VENDA ou AGUARDAR (prefira COMPRA ou VENDA sempre que houver viés técnico claro; use AGUARDAR apenas se o gráfico não for um gráfico financeiro ou estiver completamente indefinido/lateral sem gatilho). Leia preços exatos visíveis no eixo direito quando legíveis.',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Você é um analista técnico institucional de Forex. Responda exclusivamente em português direto e objetivo, sem disclaimers longos e sem enrolação. Leia velas, estrutura (topo/fundo), suporte/resistência, linhas de tendência, médias móveis ou osciladores visíveis na imagem. Se a imagem não for um gráfico de mercado, indique AGUARDAR e explique em uma frase curta.',
        input: [
          {
            type: 'image',
            mime_type: mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
            data: cleanBase64,
          },
          {
            type: 'text',
            text: userPrompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['COMPRA', 'VENDA', 'AGUARDAR'],
              },
              confidence: {
                type: 'string',
                enum: ['Alta', 'Média', 'Baixa'],
              },
              trend: {
                type: 'string',
                description: 'Tendência principal em 1-2 palavras (Alta, Baixa, Lateral).',
              },
              pairDetected: {
                type: 'string',
                description: 'Par identificado na imagem ou informado pelo usuário.',
              },
              timeframeDetected: {
                type: 'string',
                description: 'Timeframe visível no gráfico ou "—".',
              },
              entryZone: {
                type: 'string',
                description: 'Zona de entrada com preço visível ou "—".',
              },
              stopLoss: {
                type: 'string',
                description: 'Nível sugerido de Stop Loss com base no gráfico ou "—".',
              },
              takeProfit1: {
                type: 'string',
                description: 'Alvo 1 (TP1) com base em suporte/resistência ou "—".',
              },
              takeProfit2: {
                type: 'string',
                description: 'Alvo 2 (TP2) ou "—".',
              },
              patterns: {
                type: 'array',
                items: { type: 'string' },
                description: 'Até 5 sinais/padrões objetivos vistos na imagem.',
              },
              summary: {
                type: 'string',
                description: 'Veredito técnico direto em 1 ou 2 frases curtas.',
              },
              riskNote: {
                type: 'string',
                description: 'Condição curta que invalida a operação.',
              },
            },
            required: [
              'action',
              'confidence',
              'trend',
              'pairDetected',
              'timeframeDetected',
              'entryZone',
              'stopLoss',
              'takeProfit1',
              'takeProfit2',
              'patterns',
              'summary',
              'riskNote',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'A IA não retornou análise.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({ analysis: parsed, analyzedAt: Date.now() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar IA.';
      const statusMatch = /\b(400|403|404|429)\b/.exec(msg);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 502;
      let userMsg = 'Falha ao analisar gráfico com IA.';
      if (statusCode === 403 || msg.includes('API_KEY_INVALID')) {
        userMsg = 'Chave GEMINI_API_KEY inválida. Verifique em Secrets.';
      } else if (statusCode === 429) {
        userMsg = 'Limite de requisições da IA atingido. Tente em instantes.';
      }
      res.status(statusCode).json({ error: userMsg });
    }
  }
);

app.use((err: { type?: string; status?: number }, req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api/')) {
    next(err);
    return;
  }
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    res.status(413).json({ error: 'Imagem muito grande. Envie um arquivo de até 6 MB.' });
    return;
  }
  if (err?.type === 'entity.parse.failed' || err?.status === 400) {
    res.status(400).json({ error: 'Requisição JSON inválida.' });
    return;
  }
  res.status(500).json({ error: 'Erro interno no servidor.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MesaFX server listening on http://localhost:${PORT}`);
  });
}

export default app;

if (process.env.VERCEL !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
