import { normalizeBase32 } from './base32';
import type { Algorithm, OtpParams } from './types';

const DIGITS_ONLY_RE = /^\d+$/;

export function isValidAlgorithm(value: unknown): value is Algorithm {
  return value === 'SHA1' || value === 'SHA256' || value === 'SHA512';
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
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Partial<OtpParams>;
  if (typeof candidate.secret !== 'string') return false;
  const normalized = normalizeBase32(candidate.secret);
  return (
    normalized.ok &&
    normalized.value.length > 0 &&
    isValidAlgorithm(candidate.algorithm) &&
    isValidDigits(candidate.digits) &&
    isValidPeriod(candidate.period)
  );
}
