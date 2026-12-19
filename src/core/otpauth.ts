import { normalizeBase32 } from './base32';
import { isValidAlgorithm, isValidDigits, parsePeriodInput } from './otpParams';
import type { Algorithm, OtpParams, ParseError, Result } from './types';

export interface ParsedOtp {
  otp: OtpParams;
  issuer?: string;
  account?: string;
}

const OTPAUTH_RE = /^otpauth:\/\/(totp|hotp)\/([^?]*)(?:\?(.*))?$/i;
const DIGITS_ONLY_RE = /^\d+$/;

function parseAlgorithm(raw: string | null): Algorithm | null {
  if (raw === null) return 'SHA1';
  const upper = raw.toUpperCase();
  return isValidAlgorithm(upper) ? upper : null;
}

function parseDigits(raw: string | null): (6 | 7 | 8) | null {
  if (raw === null) return 6;
  if (!DIGITS_ONLY_RE.test(raw)) return null;
  const n = Number(raw);
  return isValidDigits(n) ? n : null;
}

function parsePeriod(raw: string | null): number | null {
  if (raw === null) return 30;
  return parsePeriodInput(raw);
}

export function parseOtpauth(uri: string): Result<ParsedOtp, ParseError> {
  const trimmed = uri.trim();
  const match = OTPAUTH_RE.exec(trimmed);
  if (!match) {
    return { ok: false, error: { code: 'NOT_OTPAUTH' } };
  }

  const otpType = match[1]!.toLowerCase();
  if (otpType === 'hotp') {
    return { ok: false, error: { code: 'UNSUPPORTED_TYPE' } };
  }

  const rawLabel = match[2] ?? '';
  const rawQuery = match[3] ?? '';

  const params = new URLSearchParams(rawQuery);
  const rawIssuer = params.get('issuer');
  const queryIssuer = rawIssuer !== null ? rawIssuer.trim() : '';

  const rawColonIdx = rawLabel.indexOf(':');
  let labelIssuer: string | undefined;
  let account: string | undefined;
  if (rawColonIdx >= 0) {
    let decodedIssuer: string;
    let decodedAccount: string;
    try {
      decodedIssuer = decodeURIComponent(rawLabel.slice(0, rawColonIdx));
      decodedAccount = decodeURIComponent(rawLabel.slice(rawColonIdx + 1));
    } catch {
      return { ok: false, error: { code: 'INVALID_LABEL' } };
    }
    const iss = decodedIssuer.trim();
    const acc = decodedAccount.trim();
    if (iss !== '') labelIssuer = iss;
    if (acc !== '') account = acc;
  } else {
    let decodedLabel: string;
    try {
      decodedLabel = decodeURIComponent(rawLabel);
    } catch {
      return { ok: false, error: { code: 'INVALID_LABEL' } };
    }
    const trimmedLabel = decodedLabel.trim();
    if (queryIssuer !== '' && trimmedLabel.startsWith(`${queryIssuer}:`)) {
      labelIssuer = queryIssuer;
      const acc = trimmedLabel.slice(queryIssuer.length + 1).trim();
      if (acc !== '') account = acc;
    } else if (trimmedLabel !== '') {
      account = trimmedLabel;
    }
  }

  const rawSecret = params.get('secret');
  if (rawSecret === null || rawSecret.replace(/[\s-]+/g, '').replace(/=+$/, '') === '') {
    return { ok: false, error: { code: 'MISSING_SECRET' } };
  }

  const normalizedSecret = normalizeBase32(rawSecret);
  if (!normalizedSecret.ok) {
    return { ok: false, error: { code: 'INVALID_SECRET' } };
  }

  const algorithm = parseAlgorithm(params.get('algorithm'));
  if (algorithm === null) {
    return { ok: false, error: { code: 'INVALID_ALGORITHM' } };
  }

  const digits = parseDigits(params.get('digits'));
  if (digits === null) {
    return { ok: false, error: { code: 'INVALID_DIGITS' } };
  }

  const period = parsePeriod(params.get('period'));
  if (period === null) {
    return { ok: false, error: { code: 'INVALID_PERIOD' } };
  }

  const issuer = queryIssuer !== '' ? queryIssuer : labelIssuer;

  const value: ParsedOtp = {
    otp: {
      secret: normalizedSecret.value,
      algorithm,
      digits,
      period,
    },
  };
  if (issuer !== undefined) value.issuer = issuer;
  if (account !== undefined) value.account = account;

  return { ok: true, value };
}

export function buildOtpauth(
  p: OtpParams,
  label: { issuer?: string; account?: string } = {},
): string {
  const normalized = normalizeBase32(p.secret);
  const secret = normalized.ok
    ? normalized.value
    : p.secret
        .toUpperCase()
        .replace(/[\s-]+/g, '')
        .replace(/=+$/, '');

  const issuer = label.issuer;
  const account = label.account;

  const hasIssuer = issuer !== undefined && issuer !== '';
  const hasAccount = account !== undefined && account !== '';

  const encodedLabel = hasIssuer
    ? `${encodeURIComponent(issuer)}:${hasAccount ? encodeURIComponent(account) : ''}`
    : hasAccount
      ? encodeURIComponent(account)
      : '';

  const queryParts: string[] = [`secret=${encodeURIComponent(secret)}`];
  if (hasIssuer) {
    queryParts.push(`issuer=${encodeURIComponent(issuer)}`);
  }
  queryParts.push(`algorithm=${encodeURIComponent(p.algorithm)}`);
  queryParts.push(`digits=${p.digits}`);
  queryParts.push(`period=${p.period}`);

  return `otpauth://totp/${encodedLabel}?${queryParts.join('&')}`;
}
