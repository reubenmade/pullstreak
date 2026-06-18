import { nanoid } from 'nanoid';

// No accounts. Paid status and free-use counters are device-local
// (localStorage), so they're trivially clearable/bypassable - that's a
// known, accepted tradeoff for a $2 toy app (see
// docs/deployment-infrastructure-plan.md "Holes To Poke Now #2"). Real
// enforcement of the *purchase* itself happens server-side via Stripe +
// confirm-checkout-session; this file only gates app usage on a given
// device, not whether someone actually paid.
export const FREE_LOCAL_LIMIT = 2;

const UPLOADS_KEY = 'pixelstretch.freeUploadsUsed';
const EXPORTS_KEY = 'pixelstretch.freeExportsUsed';
const PAID_KEY = 'pixelstretch.isPaid';
const DEVICE_ID_KEY = 'pixelstretch.deviceId';
const EMAIL_KEY = 'pixelstretch.email';

function getCount(key: string): number {
  const raw = localStorage.getItem(key);
  const n = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(n) ? n : 0;
}

function incrementCount(key: string): number {
  const next = getCount(key) + 1;
  localStorage.setItem(key, String(next));
  return next;
}

export function getIsPaid(): boolean {
  return localStorage.getItem(PAID_KEY) === 'true';
}

export function setIsPaid(value: boolean) {
  localStorage.setItem(PAID_KEY, value ? 'true' : 'false');
}

export function canStartNewUpload(): boolean {
  return getIsPaid() || getCount(UPLOADS_KEY) < FREE_LOCAL_LIMIT;
}

export function canExport(): boolean {
  return getIsPaid() || getCount(EXPORTS_KEY) < FREE_LOCAL_LIMIT;
}

export function incrementFreeUploadsUsed(): number {
  return incrementCount(UPLOADS_KEY);
}

export function incrementFreeExportsUsed(): number {
  return incrementCount(EXPORTS_KEY);
}

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = nanoid(21);
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function getSavedEmail(): string | null {
  return localStorage.getItem(EMAIL_KEY);
}

export function setSavedEmail(email: string) {
  localStorage.setItem(EMAIL_KEY, email);
}
