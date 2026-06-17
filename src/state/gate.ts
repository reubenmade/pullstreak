// Soft, device-level throttle only. This is NOT real enforcement - it lives in
// localStorage so it can be cleared/bypassed trivially. Real enforcement happens
// server-side (Supabase row, RLS-protected) once a user signs in; this just keeps
// casual re-upload abuse down before that point. See PROGRESS.md.

export const FREE_UPLOAD_LIMIT = 2;

const USED_KEY = 'pixelstretch.freeUploadsUsed';
// TEMP stub until Supabase auth + Stripe are wired in. Replace with a real
// server-verified session check.
const STUB_PAID_KEY = 'pixelstretch.stub.isPaid';

export function getFreeUploadsUsed(): number {
  const raw = localStorage.getItem(USED_KEY);
  const n = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(n) ? n : 0;
}

export function incrementFreeUploadsUsed(): number {
  const next = getFreeUploadsUsed() + 1;
  localStorage.setItem(USED_KEY, String(next));
  return next;
}

export function getStubIsPaid(): boolean {
  return localStorage.getItem(STUB_PAID_KEY) === 'true';
}

export function setStubIsPaid(value: boolean) {
  localStorage.setItem(STUB_PAID_KEY, value ? 'true' : 'false');
}

export function canStartNewUpload(): boolean {
  return getStubIsPaid() || getFreeUploadsUsed() < FREE_UPLOAD_LIMIT;
}
