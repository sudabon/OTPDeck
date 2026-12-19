import { normalizeBase32 } from './base32';
import { ALGORITHMS, type Algorithm, type OtpParams } from './types';

const DIGITS_ONLY_RE = /^\d+$/;

export function isValidAlgorithm(value: unknown): value is Algorithm {
  return typeof value === 'string' && (ALGORITHMS as readonly string[]).includes(value);
}

export function isValidDigits(value: unknown): value is 6 | 7 | 8 {
  return value === 6 || value === 7 || value === 8;
}

export function isValidPeriod(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function parsePeriodInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!DIGITS_ONLY_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  return isValidPeriod(n) ? n : null;
}

export function isValidOtpParams(value: unknown): value is OtpParams {
  return invalidOtpField(value) === null;
}

export function invalidOtpField(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'otp';
  const candidate = value as Partial<OtpParams>;
  if (typeof candidate.secret !== 'string') return 'otp.secret';
  const normalized = normalizeBase32(candidate.secret);
  if (!normalized.ok || !normalized.value.length) return 'otp.secret';
  if (!isValidAlgorithm(candidate.algorithm)) return 'otp.algorithm';
  if (!isValidDigits(candidate.digits)) return 'otp.digits';
  if (!isValidPeriod(candidate.period)) return 'otp.period';
  return null;
}
