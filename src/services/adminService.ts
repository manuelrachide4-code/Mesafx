import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { TRIAL_DURATION_MINUTES } from '../engine/constants';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdminPaymentRow,
  AdminUserRow,
  SubscriptionPlan,
  SubscriptionStatus,
} from '../types/forex';

export const ADMIN_EMAIL = 'neliocriar@gmail.com';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

function normalizePlan(raw: unknown): SubscriptionPlan {
  if (raw === 'monthly_1200_mzn' || raw === 'weekly' || raw === 'custom_minutes') {
    return raw;
  }
  return 'trial_40m';
}

function toMillis(value: unknown, fallback = 0): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

export async function listAllUsers(): Promise<AdminUserRow[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    const rows: AdminUserRow[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const trialStartedAtMs = toMillis(data.trialStartedAt, 0);
      const trialEndsAtMs = toMillis(
        data.trialEndsAt,
        trialStartedAtMs > 0
          ? trialStartedAtMs + TRIAL_DURATION_MINUTES * MINUTE_MS
          : 0
      );
      const rawStatus = data.subscriptionStatus;
      const subscriptionStatus: SubscriptionStatus =
        rawStatus === 'active' || rawStatus === 'expired' ? rawStatus : 'trial';

      return {
        uid: typeof data.uid === 'string' ? data.uid : d.id,
        email: typeof data.email === 'string' ? data.email : '',
        displayName:
          typeof data.displayName === 'string' ? data.displayName : 'Trader',
        trialStartedAtMs,
        trialEndsAtMs,
        subscriptionStatus,
        subscriptionPlan: normalizePlan(data.subscriptionPlan),
        updatedAtMs: toMillis(data.updatedAt, trialStartedAtMs),
      };
    });

    return rows.sort((a, b) => b.trialStartedAtMs - a.trialStartedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function listAllPayments(): Promise<AdminPaymentRow[]> {
  try {
    const snap = await getDocs(collectionGroup(db, 'payments'));
    const rows: AdminPaymentRow[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const rawStatus = data.status;
      const status: AdminPaymentRow['status'] =
        rawStatus === 'completed' || rawStatus === 'failed'
          ? rawStatus
          : 'pending';

      return {
        id: d.id,
        ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
        reference: typeof data.reference === 'string' ? data.reference : d.id,
        phone: typeof data.phone === 'string' ? data.phone : '',
        amountMzn:
          typeof data.amountMzn === 'number' ? data.amountMzn : 1200,
        status,
        providerId:
          typeof data.providerId === 'string' ? data.providerId : '',
        createdAtMs: toMillis(data.createdAt, 0),
      };
    });

    return rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payments');
  }
}

export async function adminSetUserAccess(
  uid: string,
  options: {
    status: 'active' | 'trial';
    plan: SubscriptionPlan;
    durationMs: number;
    baseMs?: number;
  }
): Promise<number> {
  const path = `users/${uid}`;
  const startMs = Math.max(Date.now(), options.baseMs ?? Date.now());
  const endsMs = startMs + Math.max(MINUTE_MS, Math.round(options.durationMs));
  try {
    await updateDoc(doc(db, 'users', uid), {
      trialEndsAt: Timestamp.fromMillis(endsMs),
      subscriptionStatus: options.status,
      subscriptionPlan: options.plan,
      updatedAt: serverTimestamp(),
    });
    return endsMs;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminActivateUserPlan(uid: string): Promise<number> {
  return adminSetUserAccess(uid, {
    status: 'active',
    plan: 'monthly_1200_mzn',
    durationMs: 30 * DAY_MS,
  });
}

export async function adminActivateWeeklyPlan(uid: string): Promise<number> {
  return adminSetUserAccess(uid, {
    status: 'active',
    plan: 'weekly',
    durationMs: 7 * DAY_MS,
  });
}

export async function adminGrantMinutes(
  uid: string,
  minutes: number,
  currentEndsAtMs = 0,
  extend = false
): Promise<number> {
  const safeMinutes = Math.max(1, Math.min(43200, Math.round(minutes)));
  const baseMs = extend && currentEndsAtMs > Date.now() ? currentEndsAtMs : Date.now();
  return adminSetUserAccess(uid, {
    status: 'trial',
    plan: safeMinutes === TRIAL_DURATION_MINUTES && !extend ? 'trial_40m' : 'custom_minutes',
    durationMs: safeMinutes * MINUTE_MS,
    baseMs,
  });
}

export async function adminExpireUser(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      subscriptionStatus: 'expired',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminResetTrial(uid: string): Promise<number> {
  return adminGrantMinutes(uid, TRIAL_DURATION_MINUTES, 0, false);
}

export async function adminConfirmPaymentAndActivate(
  ownerId: string,
  paymentId: string
): Promise<number> {
  const payPath = `users/${ownerId}/payments/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', ownerId, 'payments', paymentId), {
      status: 'completed',
    });
    return await adminActivateUserPlan(ownerId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, payPath);
  }
}

export async function adminRejectPayment(
  ownerId: string,
  paymentId: string
): Promise<void> {
  const payPath = `users/${ownerId}/payments/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', ownerId, 'payments', paymentId), {
      status: 'failed',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, payPath);
  }
}
