import { DEFAULT_RISK_CONFIG, DEFAULT_STRATEGIES, INITIAL_BALANCE } from './constants';
import {
  AccountState,
  BotEventLog,
  ClosedTrade,
  OpenPosition,
  RiskConfig,
  StrategyConfig,
} from '../types/forex';

const STORAGE_KEY = 'mesafx_workspace_v2';

export interface PersistedWorkspace {
  strategies: StrategyConfig[];
  risk: RiskConfig;
  account: AccountState;
  openPositions: OpenPosition[];
  closedTrades: ClosedTrade[];
  eventLogs: BotEventLog[];
}

export function createEmptyAccountState(balance = INITIAL_BALANCE): AccountState {
  const today = new Date().toISOString().slice(0, 10);
  return {
    initialBalance: balance,
    balance,
    dayStartBalance: balance,
    peakEquity: balance,
    dayKey: today,
  };
}

export function loadWorkspace(): PersistedWorkspace {
  const fallback: PersistedWorkspace = {
    strategies: DEFAULT_STRATEGIES,
    risk: DEFAULT_RISK_CONFIG,
    account: createEmptyAccountState(INITIAL_BALANCE),
    openPositions: [],
    closedTrades: [],
    eventLogs: [],
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    if (!Array.isArray(parsed.strategies) || parsed.strategies.length === 0) {
      return fallback;
    }
    return {
      strategies: parsed.strategies,
      risk: { ...DEFAULT_RISK_CONFIG, ...(parsed.risk ?? {}) },
      account: parsed.account ?? fallback.account,
      openPositions: Array.isArray(parsed.openPositions) ? parsed.openPositions : [],
      closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
      eventLogs: Array.isArray(parsed.eventLogs) ? parsed.eventLogs : [],
    };
  } catch {
    return fallback;
  }
}

export function saveWorkspace(data: PersistedWorkspace): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}
