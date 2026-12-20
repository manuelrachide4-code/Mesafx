import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  DEFAULT_USER_PREFERENCES,
  TRIAL_DURATION_MINUTES,
} from '../engine/constants';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  IndicatorKey,
  SignalMode,
  SubscriptionStatus,
  UserPreferencesDoc,
  UserProfileDoc,
} from '../types/forex';

const VALID_INDICATORS = new Set<IndicatorKey>([
  'emaCross',
  'emaMacro',
  'rsi',
  'macd',
  'bollinger',
  'momentum',
]);

function toMillis(value: unknown, fallback: number): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

async function fetchServerNowMs(): Promise<number> {
  try {
    const resp = await fetch('/api/server-time', {
      method: 'GET',
      cache: 'no-store',
    });
    if (resp.ok) {
      const body = (await resp.json()) as { nowMs?: unknown };
      if (typeof body.nowMs === 'number' && Number.isFinite(body.nowMs)) {
        return body.nowMs;
      }
    }
    const dateHeader = resp.headers.get('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) return parsed;
    }
  } catch {
    // Fallback to device clock when offline
  }
  return Date.now();
}

export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      const now = Date.now();
      const trialStartedAtMs = toMillis(data.trialStartedAt, now);
      const trialEndsAtMs = toMillis(
        data.trialEndsAt,
        trialStartedAtMs + TRIAL_DURATION_MINUTES * 60 * 1000
      );
      const rawStatus = data.subscriptionStatus;
      let subscriptionStatus: SubscriptionStatus =
        rawStatus === 'active' || rawStatus === 'expired' ? rawStatus : 'trial';
      const rawPlan = data.subscriptionPlan;
      const subscriptionPlan =
        rawPlan === 'monthly_1200_mzn' ||
        rawPlan === 'weekly' ||
        rawPlan === 'custom_minutes'
          ? rawPlan
          : 'trial_40m';

      const hasPaidExpiry =
        subscriptionStatus === 'active' &&
        trialEndsAtMs > trialStartedAtMs + 60 * 60 * 1000;

      if (
        (subscriptionStatus === 'trial' && now >= trialEndsAtMs) ||
        (hasPaidExpiry && now >= trialEndsAtMs)
      ) {
        subscriptionStatus = 'expired';
        void markTrialExpired(user.uid);
      }

      return {
        uid: user.uid,
        email: typeof data.email === 'string' ? data.email : user.email ?? '',
        displayName:
          typeof data.displayName === 'string'
            ? data.displayName
            : user.displayName ?? 'Trader',
        trialStartedAtMs,
        trialEndsAtMs,
        subscriptionStatus,
        subscriptionPlan,
      };
    }

    const nowMs = await fetchServerNowMs();
    const trialEndsMs = nowMs + TRIAL_DURATION_MINUTES * 60 * 1000;
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Trader')
      .trim()
      .slice(0, 80);
    const email = (user.email || '').trim().slice(0, 160);

    await setDoc(ref, {
      uid: user.uid,
      email,
      displayName,
      trialStartedAt: serverTimestamp(),
      trialEndsAt: Timestamp.fromMillis(trialEndsMs),
      subscriptionStatus: 'trial',
      subscriptionPlan: 'trial_40m',
      updatedAt: serverTimestamp(),
    });

    return {
      uid: user.uid,
      email,
      displayName,
      trialStartedAtMs: nowMs,
      trialEndsAtMs: trialEndsMs,
      subscriptionStatus: 'trial',
      subscriptionPlan: 'trial_40m',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markTrialExpired(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      subscriptionStatus: 'expired',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if already expired or server timestamp boundary not yet passed
  }
}

function sanitizePreferences(raw: Partial<UserPreferencesDoc>): UserPreferencesDoc {
  const pairs = Array.isArray(raw.pairs)
    ? Array.from(
        new Set(
          raw.pairs
            .map((p) => (typeof p === 'string' ? p.trim().toUpperCase() : ''))
            .filter((p) => /^[A-Z]{3}\/[A-Z]{3}$/.test(p))
        )
      ).slice(0, 20)
    : [];

  const enabledIndicators = Array.isArray(raw.enabledIndicators)
    ? Array.from(
        new Set(
          raw.enabledIndicators.filter((k): k is IndicatorKey =>
            VALID_INDICATORS.has(k as IndicatorKey)
          )
        )
      ).slice(0, 6)
    : [];

  const signalMode: SignalMode =
    raw.signalMode === 'trend' || raw.signalMode === 'scalper'
      ? raw.signalMode
      : 'balanced';

  const d = DEFAULT_USER_PREFERENCES.indicatorConfig;
  const c = raw.indicatorConfig ?? d;
  const num = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.max(min, Math.min(max, n));
  };

  return {
    pairs: pairs.length > 0 ? pairs : [...DEFAULT_USER_PREFERENCES.pairs],
    enabledIndicators:
      enabledIndicators.length > 0
        ? enabledIndicators
        : [...DEFAULT_USER_PREFERENCES.enabledIndicators],
    signalMode,
    indicatorConfig: {
      emaFast: Math.round(num(c.emaFast, d.emaFast, 2, 50)),
      emaSlow: Math.round(num(c.emaSlow, d.emaSlow, 3, 100)),
      emaMacro: Math.round(num(c.emaMacro, d.emaMacro, 5, 250)),
      rsiPeriod: Math.round(num(c.rsiPeriod, d.rsiPeriod, 3, 50)),
      rsiOversold: Math.round(num(c.rsiOversold, d.rsiOversold, 5, 49)),
      rsiOverbought: Math.round(num(c.rsiOverbought, d.rsiOverbought, 51, 95)),
      macdFast: Math.round(num(c.macdFast, d.macdFast, 2, 50)),
      macdSlow: Math.round(num(c.macdSlow, d.macdSlow, 4, 100)),
      macdSignal: Math.round(num(c.macdSignal, d.macdSignal, 2, 30)),
      bbPeriod: Math.round(num(c.bbPeriod, d.bbPeriod, 4, 100)),
      bbStdDev: Number(num(c.bbStdDev, d.bbStdDev, 0.5, 5).toFixed(1)),
    },
  };
}

export async function loadUserPreferences(uid: string): Promise<UserPreferencesDoc> {
  const path = `users/${uid}/preferences/workspace`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'preferences', 'workspace'));
    if (!snap.exists()) return structuredClone(DEFAULT_USER_PREFERENCES);
    return sanitizePreferences(snap.data() as Partial<UserPreferencesDoc>);
  } catch {
    return structuredClone(DEFAULT_USER_PREFERENCES);
  }
}

export async function saveUserPreferences(
  uid: string,
  prefs: UserPreferencesDoc
): Promise<UserPreferencesDoc> {
  const clean = sanitizePreferences(prefs);
  const path = `users/${uid}/preferences/workspace`;
  try {
    await setDoc(doc(db, 'users', uid, 'preferences', 'workspace'), {
      ownerId: uid,
      pairs: clean.pairs,
      enabledIndicators: clean.enabledIndicators,
      signalMode: clean.signalMode,
      indicatorConfig: clean.indicatorConfig,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordMpesaPayment(
  uid: string,
  params: {
    reference: string;
    phone: string;
    status: 'pending' | 'failed';
    providerId?: string;
  }
): Promise<void> {
  const safeId = params.reference.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `pay-${Date.now()}`;
  const path = `users/${uid}/payments/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'payments', safeId), {
      ownerId: uid,
      reference: safeId,
      phone: params.phone,
      amountMzn: 1200,
      status: params.status,
      providerId: (params.providerId || '').slice(0, 120),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
