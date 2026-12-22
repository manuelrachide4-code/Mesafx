import { DerivContractType, DerivDurationUnit } from '../engine/deriv';

export interface DerivAccountInfo {
  loginid: string;
  fullname: string;
  email: string;
  currency: string;
  balance: number;
  isVirtual: boolean;
}

export interface DerivOpenContract {
  contractId: number;
  symbol: string;
  contractType: string;
  buyPrice: number;
  payout: number;
  entrySpot: number | null;
  currentSpot: number | null;
  profit: number;
  isSold: boolean;
  status: string;
  sellTime?: number;
}

export interface DerivClientHandlers {
  onStatus?: (state: 'connecting' | 'connected' | 'disconnected' | 'error', message?: string) => void;
  onBalance?: (balance: number, currency: string) => void;
  onTick?: (symbol: string, quote: number, epoch: number) => void;
  onContractUpdate?: (contract: DerivOpenContract) => void;
}

type PendingRequest = {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: number;
};

const DERIV_API_BASE = 'https://api.derivws.com';
const DERIV_PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

export interface DerivOAuthConfig {
  oauthConfigured: boolean;
  statelessReady?: boolean;
  redirectUri: string;
  scope: string;
}

export interface DerivSessionStatus {
  connected: boolean;
  mode: 'oauth' | 'pat' | null;
  appId: string | null;
  remembered: boolean;
}

export async function fetchDerivOAuthConfig(): Promise<DerivOAuthConfig> {
  const resp = await fetch('/api/deriv/config', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error('Não foi possível ler a configuração OAuth da Deriv.');
  }
  return (await resp.json()) as DerivOAuthConfig;
}

export async function fetchDerivSessionStatus(): Promise<DerivSessionStatus> {
  const resp = await fetch('/api/deriv/status', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!resp.ok) {
    return { connected: false, mode: null, appId: null, remembered: false };
  }
  const data = (await resp.json()) as Partial<DerivSessionStatus>;
  return {
    connected: Boolean(data.connected),
    mode: data.mode === 'pat' || data.mode === 'oauth' ? data.mode : null,
    appId: typeof data.appId === 'string' && data.appId ? data.appId : null,
    remembered: Boolean(data.remembered),
  };
}

export async function fetchDerivOAuthStatus(): Promise<boolean> {
  return (await fetchDerivSessionStatus()).connected;
}

export async function saveDerivPatSession(
  token: string,
  appId: string,
  remember: boolean
): Promise<{ accounts: DerivAccountInfo[]; appId: string; remembered: boolean }> {
  const resp = await fetch('/api/deriv/session/pat', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ token: token.trim(), appId: appId.trim(), remember }),
  });
  const raw = await resp.text();
  if (!resp.ok) {
    throw new Error(parseErrorText(resp.status, raw));
  }
  let parsed: {
    appId?: string;
    remembered?: boolean;
    accountsPayload?: unknown;
  } = {};
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new Error('Resposta inválida ao salvar sessão Deriv.');
  }
  const accounts = normalizeAccountList(parsed.accountsPayload);
  if (accounts.length === 0) {
    throw new Error('Nenhuma conta Deriv Options encontrada para este token.');
  }
  return {
    accounts,
    appId: typeof parsed.appId === 'string' && parsed.appId ? parsed.appId : appId.trim(),
    remembered: Boolean(parsed.remembered),
  };
}

export async function fetchDerivOAuthUrl(): Promise<string> {
  const resp = await fetch('/api/deriv/oauth/url', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!resp.ok || !data.url) {
    throw new Error(
      data.error || 'OAuth Deriv não configurado no servidor (DERIV_CLIENT_ID).'
    );
  }
  return data.url;
}

export async function logoutDerivOAuth(): Promise<void> {
  await fetch('/api/deriv/logout', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
  }).catch(() => undefined);
}

function buildAuthHeaders(token: string, appId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/json',
  };
  const cleanAppId = (appId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanAppId) {
    headers['Deriv-App-ID'] = cleanAppId;
  }
  return headers;
}

function parseErrorText(status: number, raw: string): string {
  try {
    const json = JSON.parse(raw) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof json.error === 'string' && json.error) return json.error;
    if (typeof json.error === 'object' && json.error?.message) return json.error.message;
    if (typeof json.message === 'string' && json.message) return json.message;
  } catch {
    // Plain text error body
  }
  const clean = raw.trim().slice(0, 180);
  if (status === 401) {
    return clean
      ? `Autorização recusada pela Deriv (401): ${clean}`
      : 'Token ou App ID inválido na Deriv (401).';
  }
  if (status === 403) {
    return clean
      ? `Permissão negada pela Deriv (403): ${clean}`
      : 'O token não tem permissão para contas Options (403).';
  }
  return clean ? `Erro Deriv (HTTP ${status}): ${clean}` : `Erro Deriv (HTTP ${status}).`;
}

function normalizeAccountList(body: unknown): DerivAccountInfo[] {
  let rawList: unknown[] = [];
  if (Array.isArray(body)) {
    rawList = body;
  } else if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (Array.isArray(obj.data)) rawList = obj.data;
    else if (Array.isArray(obj.accounts)) rawList = obj.accounts;
    else if (obj.data && typeof obj.data === 'object') {
      const inner = obj.data as Record<string, unknown>;
      if (Array.isArray(inner.accounts)) rawList = inner.accounts;
    }
  }

  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const id = String(item.account_id ?? item.loginid ?? item.id ?? '');
      const typeStr = String(item.account_type ?? item.type ?? '').toLowerCase();
      const isVirtual =
        typeStr === 'demo' ||
        typeStr === 'virtual' ||
        Boolean(item.is_virtual) ||
        id.toUpperCase().startsWith('VR') ||
        id.toUpperCase().startsWith('DEMO');
      return {
        loginid: id,
        fullname: String(item.fullname ?? item.name ?? id),
        email: String(item.email ?? ''),
        currency: String(item.currency ?? 'USD'),
        balance: Number(item.balance ?? 0),
        isVirtual,
      };
    })
    .filter((acc) => acc.loginid.length > 0);
}

function extractOtpWsUrl(body: unknown, isVirtual: boolean): string | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const inner = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;

  const directUrl =
    typeof inner.websocket_url === 'string'
      ? inner.websocket_url
      : typeof inner.url === 'string'
      ? inner.url
      : typeof obj.websocket_url === 'string'
      ? obj.websocket_url
      : typeof obj.url === 'string'
      ? obj.url
      : null;

  if (directUrl && directUrl.startsWith('wss://')) {
    return directUrl;
  }

  const otp =
    typeof inner.otp === 'string'
      ? inner.otp
      : typeof obj.otp === 'string'
      ? obj.otp
      : null;

  if (otp) {
    const scope = isVirtual ? 'demo' : 'real';
    return `wss://api.derivws.com/trading/v1/options/ws/${scope}?otp=${encodeURIComponent(otp)}`;
  }

  return null;
}

export class DerivWsClient {
  private ws: WebSocket | null = null;
  private reqCounter = 1;
  private pending = new Map<number, PendingRequest>();
  private pingTimer: number | null = null;
  private handlers: DerivClientHandlers;
  private destroyed = false;
  private directBuyMode: 'underlying_symbol' | 'symbol' | 'proposal' = 'underlying_symbol';
  private activeTickSubId: string | null = null;

  constructor(handlers: DerivClientHandlers = {}) {
    this.handlers = handlers;
  }

  public isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * Lists Deriv Options accounts via the official v1 REST endpoint (api.derivws.com).
   */
  public async listAccounts(token: string, appId?: string): Promise<DerivAccountInfo[]> {
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new Error('Informe o seu Token API (PAT) da Deriv.');
    }

    const resp = await fetch(`${DERIV_API_BASE}/trading/v1/options/accounts`, {
      method: 'GET',
      headers: buildAuthHeaders(cleanToken, appId),
    });
    const raw = await resp.text();
    if (!resp.ok) {
      throw new Error(parseErrorText(resp.status, raw));
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Resposta inválida da API de contas da Deriv.');
    }

    const accounts = normalizeAccountList(parsed);
    if (accounts.length === 0) {
      throw new Error('Nenhuma conta Deriv Options encontrada para este token.');
    }
    return accounts;
  }

  /**
   * Connects to a specific account using the official OTP WebSocket handshake on api.derivws.com.
   */
  public async connectAccount(
    token: string,
    account: DerivAccountInfo,
    appId?: string
  ): Promise<DerivAccountInfo> {
    this.disconnect(true);
    this.destroyed = false;
    this.handlers.onStatus?.('connecting');

    const otpResp = await fetch(
      `${DERIV_API_BASE}/trading/v1/options/accounts/${encodeURIComponent(account.loginid)}/otp`,
      {
        method: 'POST',
        headers: {
          ...buildAuthHeaders(token, appId),
          'Content-Type': 'application/json',
        },
      }
    );

    const otpRaw = await otpResp.text();
    if (!otpResp.ok) {
      this.handlers.onStatus?.('error');
      throw new Error(parseErrorText(otpResp.status, otpRaw));
    }

    let otpJson: unknown = null;
    try {
      otpJson = JSON.parse(otpRaw);
    } catch {
      this.handlers.onStatus?.('error');
      throw new Error('Resposta OTP inválida da Deriv.');
    }

    const wsUrl = extractOtpWsUrl(otpJson, account.isVirtual);
    if (!wsUrl) {
      this.handlers.onStatus?.('error');
      throw new Error('A Deriv não devolveu o endereço WebSocket autenticado.');
    }

    await this.openSocket(wsUrl);

    // Subscribe to real-time balance updates on the scoped WebSocket
    void this.sendFireAndForget({ balance: 1, subscribe: 1 });
    this.handlers.onStatus?.('connected');
    return account;
  }

  /**
   * Lists Deriv Options accounts via the server-side OAuth 2.0 session proxy.
   */
  public async listAccountsViaOAuth(): Promise<DerivAccountInfo[]> {
    const resp = await fetch('/api/deriv/accounts', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    const raw = await resp.text();
    if (!resp.ok) {
      throw new Error(parseErrorText(resp.status, raw));
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Resposta inválida ao listar contas OAuth da Deriv.');
    }

    const accounts = normalizeAccountList(parsed);
    if (accounts.length === 0) {
      throw new Error('Nenhuma conta Deriv Options encontrada nesta sessão OAuth.');
    }
    return accounts;
  }

  /**
   * Connects to a Deriv account using a server-proxied OAuth OTP handshake.
   */
  public async connectAccountViaOAuth(account: DerivAccountInfo): Promise<DerivAccountInfo> {
    this.disconnect(true);
    this.destroyed = false;
    this.handlers.onStatus?.('connecting');

    const otpResp = await fetch(
      `/api/deriv/accounts/${encodeURIComponent(account.loginid)}/otp`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
      }
    );
    const otpRaw = await otpResp.text();
    if (!otpResp.ok) {
      this.handlers.onStatus?.('error');
      throw new Error(parseErrorText(otpResp.status, otpRaw));
    }

    let otpJson: unknown = null;
    try {
      otpJson = JSON.parse(otpRaw);
    } catch {
      this.handlers.onStatus?.('error');
      throw new Error('Resposta OTP inválida da Deriv.');
    }

    const wsUrl = extractOtpWsUrl(otpJson, account.isVirtual);
    if (!wsUrl) {
      this.handlers.onStatus?.('error');
      throw new Error('A Deriv não devolveu o endereço WebSocket autenticado.');
    }

    await this.openSocket(wsUrl);
    void this.sendFireAndForget({ balance: 1, subscribe: 1 });
    this.handlers.onStatus?.('connected');
    return account;
  }

  /**
   * Connects to Deriv's public real-time tick stream (no token required).
   */
  public async connectPublicFeed(): Promise<void> {
    this.disconnect(true);
    this.destroyed = false;
    this.handlers.onStatus?.('connecting');
    await this.openSocket(DERIV_PUBLIC_WS);
    this.handlers.onStatus?.('connected');
  }

  private async openSocket(url: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;

      const openTimeout = window.setTimeout(() => {
        ws.close();
        reject(new Error('Tempo esgotado ao ligar ao WebSocket da Deriv (api.derivws.com).'));
      }, 12000);

      ws.onopen = () => {
        window.clearTimeout(openTimeout);
        this.startPing();
        resolve();
      };

      ws.onerror = () => {
        window.clearTimeout(openTimeout);
        reject(new Error('Falha ao abrir ligação WebSocket com api.derivws.com.'));
      };

      ws.onclose = () => {
        this.stopPing();
        this.rejectAllPending(new Error('Ligação WebSocket encerrada.'));
        if (!this.destroyed) {
          this.handlers.onStatus?.('disconnected');
        }
      };

      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as Record<string, unknown>;
          this.handleMessage(data);
        } catch {
          // Ignore malformed frame
        }
      };
    });
  }

  public async fetchTickHistory(symbol: string, count = 80): Promise<number[]> {
    const resp = await this.request({
      ticks_history: symbol,
      count,
      end: 'latest',
      style: 'ticks',
    });
    const history = resp.history as { prices?: unknown[] } | undefined;
    if (!history || !Array.isArray(history.prices)) return [];
    return history.prices
      .map((p) => Number(p))
      .filter((n) => Number.isFinite(n) && n > 0);
  }

  public async subscribeTicks(symbol: string): Promise<void> {
    if (this.activeTickSubId) {
      const oldId = this.activeTickSubId;
      this.activeTickSubId = null;
      await this.request({ forget: oldId }).catch(() => undefined);
    } else {
      await this.request({ forget_all: 'ticks' }).catch(() => undefined);
    }
    const resp = await this.request({ ticks: symbol, subscribe: 1 });
    const sub = resp.subscription as { id?: string } | undefined;
    if (sub?.id) this.activeTickSubId = sub.id;
  }

  /**
   * Fetches tick history and attaches a live tick stream in one sequential,
   * race-free handshake (avoids forget_all cancelling the new subscription).
   */
  public async subscribeTicksWithHistory(symbol: string, count = 90): Promise<number[]> {
    if (this.activeTickSubId) {
      const oldId = this.activeTickSubId;
      this.activeTickSubId = null;
      await this.request({ forget: oldId }).catch(() => undefined);
    } else {
      await this.request({ forget_all: 'ticks' }).catch(() => undefined);
    }
    const resp = await this.request({
      ticks_history: symbol,
      count,
      end: 'latest',
      style: 'ticks',
      subscribe: 1,
    });
    const sub = resp.subscription as { id?: string } | undefined;
    if (sub?.id) {
      this.activeTickSubId = sub.id;
    }
    const history = resp.history as { prices?: unknown[] } | undefined;
    if (!history || !Array.isArray(history.prices)) return [];
    return history.prices
      .map((p) => Number(p))
      .filter((n) => Number.isFinite(n) && n > 0);
  }

  public async buyRiseFallContract(params: {
    symbol: string;
    contractType: DerivContractType;
    stake: number;
    currency: string;
    duration: number;
    durationUnit: DerivDurationUnit;
  }): Promise<{
    contractId: number;
    buyPrice: number;
    payout: number;
    longcode: string;
    latencyMs: number;
  }> {
    const startedAt = performance.now();
    const amount = Number(Math.max(0.35, params.stake).toFixed(2));
    const duration = Math.max(1, Math.floor(params.duration));

    const finishBuy = (
      buy: { contract_id?: number; buy_price?: number; payout?: number; longcode?: string } | undefined,
      fallbackPayout = 0
    ) => {
      if (!buy?.contract_id) {
        throw new Error('Ordem não confirmada pela Deriv.');
      }
      const contractId = Number(buy.contract_id);
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      // Fire-and-forget live contract tracking (0ms added to fill latency)
      void this.sendFireAndForget({
        proposal_open_contract: 1,
        contract_id: contractId,
        subscribe: 1,
      });
      return {
        contractId,
        buyPrice: Number(buy.buy_price ?? amount),
        payout: Number(buy.payout ?? fallbackPayout),
        longcode: String(buy.longcode ?? ''),
        latencyMs,
      };
    };

    const isSchemaFallbackError = (err: unknown): boolean => {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      return (
        msg.includes('unexpected') ||
        msg.includes('unrecognised') ||
        msg.includes('unrecognized') ||
        msg.includes('additionalproperties') ||
        msg.includes('underlying_symbol') ||
        msg.includes('property symbol') ||
        msg.includes('inputvalidationfailed') ||
        msg.includes('invalid symbol') ||
        msg.includes('missing required')
      );
    };

    // Fast path: single round-trip direct buy (cuts execution time roughly in half)
    if (this.directBuyMode !== 'proposal') {
      const tryDirect = async (symbolKey: 'underlying_symbol' | 'symbol') => {
        const buyResp = await this.request({
          buy: 1,
          price: amount,
          parameters: {
            amount,
            basis: 'stake',
            contract_type: params.contractType,
            currency: params.currency,
            duration,
            duration_unit: params.durationUnit,
            [symbolKey]: params.symbol,
          },
        });
        return finishBuy(
          buyResp.buy as
            | { contract_id?: number; buy_price?: number; payout?: number; longcode?: string }
            | undefined
        );
      };

      if (this.directBuyMode === 'underlying_symbol') {
        try {
          return await tryDirect('underlying_symbol');
        } catch (err) {
          if (!isSchemaFallbackError(err)) throw err;
          this.directBuyMode = 'symbol';
        }
      }

      if (this.directBuyMode === 'symbol') {
        try {
          return await tryDirect('symbol');
        } catch (err) {
          if (!isSchemaFallbackError(err)) throw err;
          this.directBuyMode = 'proposal';
        }
      }
    }

    // Compatible fallback: 2-step proposal -> buy
    const proposalResp = await this.request({
      proposal: 1,
      amount,
      basis: 'stake',
      contract_type: params.contractType,
      currency: params.currency,
      underlying_symbol: params.symbol,
      duration,
      duration_unit: params.durationUnit,
    });

    const proposal = proposalResp.proposal as
      | { id?: string; payout?: number; ask_price?: number }
      | undefined;
    if (!proposal?.id) {
      throw new Error('Deriv não devolveu proposta válida para este ativo/horário.');
    }

    const buyResp = await this.request({
      buy: proposal.id,
      price: Number((proposal.ask_price ?? amount).toFixed(2)),
    });

    return finishBuy(
      buyResp.buy as
        | { contract_id?: number; buy_price?: number; payout?: number; longcode?: string }
        | undefined,
      proposal.payout ?? 0
    );
  }

  public disconnect(silent = false): void {
    this.destroyed = true;
    this.activeTickSubId = null;
    this.stopPing();
    this.rejectAllPending(new Error('Desconectado pelo utilizador.'));
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    if (!silent) {
      this.handlers.onStatus?.('disconnected');
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.isOpen()) {
        void this.sendFireAndForget({ ping: 1 });
      }
    }, 25000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, entry] of this.pending) {
      window.clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  private async sendFireAndForget(payload: Record<string, unknown>): Promise<void> {
    if (!this.isOpen() || !this.ws) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send failure
    }
  }

  private request(payload: Record<string, unknown>, timeoutMs = 15000): Promise<Record<string, unknown>> {
    if (!this.isOpen() || !this.ws) {
      return Promise.reject(new Error('Sem ligação WebSocket à Deriv.'));
    }

    const reqId = this.reqCounter++;
    const body = { ...payload, req_id: reqId };

    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Deriv não respondeu a tempo.'));
      }, timeoutMs);

      this.pending.set(reqId, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify(body));
      } catch (err) {
        window.clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err instanceof Error ? err : new Error('Erro ao enviar pedido à Deriv.'));
      }
    });
  }

  private handleMessage(data: Record<string, unknown>): void {
    const reqId = typeof data.req_id === 'number' ? data.req_id : null;
    const errObj = data.error as { message?: string; code?: string } | undefined;

    if (reqId !== null && this.pending.has(reqId)) {
      const entry = this.pending.get(reqId)!;
      this.pending.delete(reqId);
      window.clearTimeout(entry.timer);
      if (errObj?.message) {
        entry.reject(new Error(errObj.message));
      } else {
        entry.resolve(data);
      }
      return;
    }

    const msgType = String(data.msg_type ?? '');

    if (msgType === 'balance') {
      const b = data.balance as { balance?: number; currency?: string } | undefined;
      if (b && typeof b.balance === 'number') {
        this.handlers.onBalance?.(b.balance, String(b.currency ?? 'USD'));
      }
      return;
    }

    if (msgType === 'tick') {
      const sub = data.subscription as { id?: string } | undefined;
      const t = data.tick as { symbol?: string; quote?: number; epoch?: number; id?: string } | undefined;
      if (!this.activeTickSubId) {
        this.activeTickSubId = sub?.id ?? t?.id ?? null;
      }
      if (t && t.symbol && typeof t.quote === 'number') {
        this.handlers.onTick?.(t.symbol, t.quote, Number(t.epoch ?? Date.now() / 1000));
      }
      return;
    }

    if (msgType === 'proposal_open_contract') {
      const c = data.proposal_open_contract as Record<string, unknown> | undefined;
      if (!c || !c.contract_id) return;
      const contract: DerivOpenContract = {
        contractId: Number(c.contract_id),
        symbol: String(c.underlying_symbol ?? c.underlying ?? ''),
        contractType: String(c.contract_type ?? ''),
        buyPrice: Number(c.buy_price ?? 0),
        payout: Number(c.payout ?? 0),
        entrySpot: c.entry_spot !== undefined ? Number(c.entry_spot) : null,
        currentSpot: c.current_spot !== undefined ? Number(c.current_spot) : null,
        profit: Number(c.profit ?? 0),
        isSold: Boolean(c.is_sold),
        status: String(c.status ?? 'open'),
        sellTime: typeof c.sell_time === 'number' ? c.sell_time : undefined,
      };
      this.handlers.onContractUpdate?.(contract);
    }
  }
}
