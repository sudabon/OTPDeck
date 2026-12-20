import { parseOtpauthLine, type ImportErrorCode } from './manualInput';
import type { ParsedOtp } from './otpauth';

export const QR_PREVIEW_MAX_LENGTH = 30;

export type QrContentResult =
  | { kind: 'totp'; parsed: ParsedOtp }
  | { kind: 'hotp' }
  | { kind: 'totp_error'; reasonCode: ImportErrorCode }
  | { kind: 'other'; preview: string };

const TOTP_PREFIX_RE = /^otpauth:\/\/totp(?:[/?#]|$)/i;
const HOTP_PREFIX_RE = /^otpauth:\/\/hotp(?:[/?#]|$)/i;
const OTPAUTH_SCHEME_RE = /^otpauth/i;

export function truncateQrPreview(raw: string): string {
  const trimmed = raw.trim();
  let safe = trimmed;
  if (OTPAUTH_SCHEME_RE.test(safe)) {
    const queryIdx = safe.indexOf('?');
    if (queryIdx >= 0) {
      safe = safe.slice(0, queryIdx);
    }
  }
  return Array.from(safe).slice(0, QR_PREVIEW_MAX_LENGTH).join('');
}

export function classifyQrContent(raw: string): QrContentResult {
  const trimmed = raw.trim();

  if (HOTP_PREFIX_RE.test(trimmed)) {
    return { kind: 'hotp' };
  }

  if (TOTP_PREFIX_RE.test(trimmed)) {
    const parsed = parseOtpauthLine(trimmed);
    if (parsed.ok) {
      return { kind: 'totp', parsed: parsed.value };
    }
    return { kind: 'totp_error', reasonCode: parsed.error.code };
  }

  return { kind: 'other', preview: truncateQrPreview(trimmed) };
}
