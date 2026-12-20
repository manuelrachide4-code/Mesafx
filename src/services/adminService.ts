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
  SubscriptionStatus,
} from '../types/forex';

export const ADMIN_EMAIL = 'neliocriar@gmail.com';

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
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
          ? trialStartedAtMs + TRIAL_DURATION_MINUTES * 60 * 1000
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
        subscriptionPlan:
          data.subscriptionPlan === 'monthly_1200_mzn'
            ? 'monthly_1200_mzn'
            : 'trial_40m',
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

export async function adminActivateUserPlan(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      subscriptionStatus: 'active',
      subscriptionPlan: 'monthly_1200_mzn',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
  const path = `users/${uid}`;
  const trialEndsMs = Date.now() + TRIAL_DURATION_MINUTES * 60 * 1000;
  try {
    await updateDoc(doc(db, 'users', uid), {
      trialStartedAt: serverTimestamp(),
      trialEndsAt: Timestamp.fromMillis(trialEndsMs),
      subscriptionStatus: 'trial',
      subscriptionPlan: 'trial_40m',
      updatedAt: serverTimestamp(),
    });
    return trialEndsMs;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminConfirmPaymentAndActivate(
  ownerId: string,
  paymentId: string
): Promise<void> {
  const payPath = `users/${ownerId}/payments/${paymentId}`;
  try {
    await updateDoc(doc(db, 'users', ownerId, 'payments', paymentId), {
      status: 'completed',
    });
    await adminActivateUserPlan(ownerId);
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
