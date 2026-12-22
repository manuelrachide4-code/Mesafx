import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { SUBSCRIPTION_PRICE_MZN, TRIAL_DURATION_MINUTES } from '../engine/constants';
import { db, handleFirestoreError, OperationType } from '../firebase';

export interface AppPublicConfig {
  priceMzn: number;
  trialMinutes: number;
  mpesaManualNumber: string;
  supportWhatsApp: string;
  paymentNotice: string;
  updatedBy?: string;
  updatedAtMs?: number;
}

export interface IntegrationsStatusPayload {
  host: string;
  integrations: {
    fastforex: boolean;
    mpesa: boolean;
    gemini: boolean;
    derivClientId: boolean;
    derivSessionSecret: boolean;
  };
}

export const DEFAULT_APP_PUBLIC_CONFIG: AppPublicConfig = {
  priceMzn: SUBSCRIPTION_PRICE_MZN,
  trialMinutes: TRIAL_DURATION_MINUTES,
  mpesaManualNumber: '',
  supportWhatsApp: '',
  paymentNotice: '',
};

const PHONE_SANITIZE_REGEX = /[^0-9+()\-\s]/g;

export function sanitizeAppPublicConfig(input: Partial<AppPublicConfig>): AppPublicConfig {
  const priceRaw = Number(input.priceMzn);
  const priceMzn = Number.isFinite(priceRaw)
    ? Math.max(1, Math.min(1_000_000, Math.round(priceRaw)))
    : SUBSCRIPTION_PRICE_MZN;

  const trialRaw = Number(input.trialMinutes);
  const trialMinutes = Number.isFinite(trialRaw)
    ? Math.max(1, Math.min(43_200, Math.round(trialRaw)))
    : TRIAL_DURATION_MINUTES;

  const mpesaManualNumber = String(input.mpesaManualNumber ?? '')
    .replace(PHONE_SANITIZE_REGEX, '')
    .trim()
    .slice(0, 30);

  const supportWhatsApp = String(input.supportWhatsApp ?? '')
    .replace(PHONE_SANITIZE_REGEX, '')
    .trim()
    .slice(0, 30);

  const paymentNotice = String(input.paymentNotice ?? '')
    .trim()
    .slice(0, 240);

  return {
    priceMzn,
    trialMinutes,
    mpesaManualNumber,
    supportWhatsApp,
    paymentNotice,
  };
}

export async function fetchAppPublicConfig(): Promise<AppPublicConfig> {
  try {
    const snap = await getDoc(doc(db, 'appConfig', 'public'));
    if (!snap.exists()) {
      return { ...DEFAULT_APP_PUBLIC_CONFIG };
    }
    const data = snap.data() as Record<string, unknown>;
    const clean = sanitizeAppPublicConfig({
      priceMzn: Number(data.priceMzn),
      trialMinutes: Number(data.trialMinutes),
      mpesaManualNumber: typeof data.mpesaManualNumber === 'string' ? data.mpesaManualNumber : '',
      supportWhatsApp: typeof data.supportWhatsApp === 'string' ? data.supportWhatsApp : '',
      paymentNotice: typeof data.paymentNotice === 'string' ? data.paymentNotice : '',
    });
    const updatedAt = data.updatedAt;
    const updatedAtMs =
      updatedAt instanceof Timestamp
        ? updatedAt.toMillis()
        : typeof updatedAt === 'number'
        ? updatedAt
        : undefined;
    return {
      ...clean,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
      updatedAtMs,
    };
  } catch {
    return { ...DEFAULT_APP_PUBLIC_CONFIG };
  }
}

export async function saveAppPublicConfig(
  input: Partial<AppPublicConfig>,
  adminEmail: string
): Promise<AppPublicConfig> {
  const clean = sanitizeAppPublicConfig(input);
  const path = 'appConfig/public';
  try {
    await setDoc(doc(db, 'appConfig', 'public'), {
      ...clean,
      updatedBy: adminEmail.trim().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    return {
      ...clean,
      updatedBy: adminEmail.trim().slice(0, 160),
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchIntegrationsStatus(): Promise<IntegrationsStatusPayload | null> {
  try {
    const resp = await fetch('/api/admin/integrations-status', { cache: 'no-store' });
    if (!resp.ok) return null;
    return (await resp.json()) as IntegrationsStatusPayload;
  } catch {
    return null;
  }
}
