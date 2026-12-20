import { normalizeBase32 } from './base32';
import { parseOtpauth, type ParsedOtp } from './otpauth';
import type { OtpParams, ParseErrorCode, Result } from './types';

export const SHORT_SECRET_MIN_LENGTH = 16;

export type ImportErrorCode =
  | 'NOT_OTPAUTH'
  | 'HOTP_UNSUPPORTED'
  | 'UNSUPPORTED_OTP_TYPE'
  | 'MISSING_SECRET'
  | 'INVALID_SECRET'
  | 'INVALID_ALGORITHM'
  | 'INVALID_DIGITS'
  | 'INVALID_PERIOD'
  | 'INVALID_URI'
  | 'BASE32_INVALID_CHAR'
  | 'BASE32_INVALID_FORMAT';

export type ManualInputWarningCode = 'SHORT_SECRET';

export type ManualInputResult =
  | { kind: 'empty' }
  | { kind: 'uri'; parsed: ParsedOtp }
  | { kind: 'bulk'; text: string }
  | { kind: 'secret'; otp: OtpParams; warning?: ManualInputWarningCode }
  | { kind: 'error'; reasonCode: ImportErrorCode };

const OTPAUTH_PREFIX_RE = /^otpauth:\/\//i;
const OTPAUTH_TYPE_RE = /^otpauth:\/\/([^/?#]+)(?:[/?#]|$)/i;
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

function mapParseErrorCode(code: ParseErrorCode): ImportErrorCode {
  switch (code) {
    case 'NOT_OTPAUTH':
      return 'INVALID_URI';
    case 'UNSUPPORTED_TYPE':
      return 'HOTP_UNSUPPORTED';
    case 'INVALID_LABEL':
      return 'INVALID_URI';
    case 'MISSING_SECRET':
      return 'MISSING_SECRET';
    case 'INVALID_SECRET':
      return 'INVALID_SECRET';
    case 'INVALID_ALGORITHM':
      return 'INVALID_ALGORITHM';
    case 'INVALID_DIGITS':
      return 'INVALID_DIGITS';
    case 'INVALID_PERIOD':
      return 'INVALID_PERIOD';
  }
}

export function parseOtpauthLine(rawLine: string): Result<ParsedOtp, { code: ImportErrorCode }> {
  const trimmed = rawLine.trim();
  if (!OTPAUTH_PREFIX_RE.test(trimmed)) {
    return { ok: false, error: { code: 'NOT_OTPAUTH' } };
  }

  const typeMatch = OTPAUTH_TYPE_RE.exec(trimmed);
  if (!typeMatch) {
    return { ok: false, error: { code: 'INVALID_URI' } };
  }

  const otpType = typeMatch[1]!.toLowerCase();
  if (otpType === 'hotp') {
    return { ok: false, error: { code: 'HOTP_UNSUPPORTED' } };
  }
  if (otpType !== 'totp') {
    return { ok: false, error: { code: 'UNSUPPORTED_OTP_TYPE' } };
  }

  const parsed = parseOtpauth(trimmed);
  if (!parsed.ok) {
    return { ok: false, error: { code: mapParseErrorCode(parsed.error.code) } };
  }
  return parsed;
}

export function prenormalizeBase32Input(raw: string): string {
  return raw.replace(/[\s\-=]+/g, '').toUpperCase();
}

export function classifyManualInput(raw: string): ManualInputResult {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return { kind: 'empty' };
  }

  const hasOtpauthLine = lines.some((line) => OTPAUTH_PREFIX_RE.test(line));
  if (lines.length >= 2 && hasOtpauthLine) {
    return { kind: 'bulk', text: raw };
  }

  if (lines.length === 1 && hasOtpauthLine) {
    const parsed = parseOtpauthLine(lines[0]!);
    if (!parsed.ok) {
      return { kind: 'error', reasonCode: parsed.error.code };
    }
    return { kind: 'uri', parsed: parsed.value };
  }

  if (lines.some((line) => URI_SCHEME_RE.test(line))) {
    return { kind: 'error', reasonCode: 'NOT_OTPAUTH' };
  }

  const prenormalized = prenormalizeBase32Input(raw);
  if (prenormalized.length === 0) {
    return { kind: 'error', reasonCode: 'BASE32_INVALID_FORMAT' };
  }

  const normalized = normalizeBase32(prenormalized);
  if (!normalized.ok) {
    if (normalized.error.code === 'INVALID_CHAR') {
      return { kind: 'error', reasonCode: 'BASE32_INVALID_CHAR' };
    }
    return { kind: 'error', reasonCode: 'BASE32_INVALID_FORMAT' };
  }

  const otp: OtpParams = {
    secret: normalized.value,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  };

  if (normalized.value.length < SHORT_SECRET_MIN_LENGTH) {
    return { kind: 'secret', otp, warning: 'SHORT_SECRET' };
  }
  return { kind: 'secret', otp };
}
