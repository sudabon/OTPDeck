import type { Base32Error, Result } from './types';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const DECODE_MAP: Record<string, number> = Object.fromEntries(
  Array.from(ALPHABET, (ch, idx) => [ch, idx]),
);

const INVALID_REMAINDERS = new Set([1, 3, 6]);

export function normalizeBase32(input: string): Result<string, Base32Error> {
  const normalized = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === undefined || DECODE_MAP[ch] === undefined) {
      return { ok: false, error: { code: 'INVALID_CHAR' } };
    }
  }

  const rem = normalized.length % 8;
  if (INVALID_REMAINDERS.has(rem)) {
    return { ok: false, error: { code: 'INVALID_LENGTH' } };
  }

  const trailingBits = (normalized.length * 5) % 8;
  if (trailingBits > 0) {
    const lastChar = normalized[normalized.length - 1];
    const lastVal = lastChar !== undefined ? DECODE_MAP[lastChar] : undefined;
    if (lastVal !== undefined && (lastVal & ((1 << trailingBits) - 1)) !== 0) {
      return { ok: false, error: { code: 'NONZERO_TRAILING_BITS' } };
    }
  }

  return { ok: true, value: normalized };
}

export function decodeBase32(input: string): Result<Uint8Array, Base32Error> {
  const norm = normalizeBase32(input);
  if (!norm.ok) return norm;

  const str = norm.value;
  const out = new Uint8Array(Math.floor((str.length * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let outIdx = 0;

  for (let i = 0; i < str.length; i++) {
    const val = DECODE_MAP[str[i]!]!;
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buffer >>> bits) & 0xff;
    }
  }

  return { ok: true, value: out };
}

export function encodeBase32(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31]!;
    }
  }

  if (bits > 0) {
    out += ALPHABET[(buffer << (5 - bits)) & 31]!;
  }

  return out;
}
