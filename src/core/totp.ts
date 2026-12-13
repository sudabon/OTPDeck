import { decodeBase32 } from './base32';
import type { Algorithm, KeyCache, OtpParams } from './types';

const HASH_NAME: Record<Algorithm, 'SHA-1' | 'SHA-256' | 'SHA-512'> = {
  SHA1: 'SHA-1',
  SHA256: 'SHA-256',
  SHA512: 'SHA-512',
};

export function counterAt(period: number, nowMs: number): bigint {
  const secs = Math.floor(nowMs / 1000);
  return BigInt(Math.floor(secs / period));
}

export function secondsRemaining(period: number, nowMs: number): number {
  const secs = Math.floor(nowMs / 1000);
  const mod = ((secs % period) + period) % period;
  return period - mod;
}

async function getHmacKey(p: OtpParams, keyCache?: KeyCache): Promise<CryptoKey> {
  const cached = keyCache?.get(p);
  if (cached) return cached;

  const decoded = decodeBase32(p.secret);
  if (!decoded.ok || decoded.value.byteLength === 0) {
    throw new Error('Invalid Base32 secret');
  }

  const keyBytes = new Uint8Array(decoded.value);
  const promise = globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: HASH_NAME[p.algorithm] },
    false,
    ['sign'],
  );

  if (keyCache) {
    keyCache.set(p, promise);
  }

  return promise;
}

export async function totp(p: OtpParams, nowMs: number, keyCache?: KeyCache): Promise<string> {
  const key = await getHmacKey(p, keyCache);
  const counter = counterAt(p.period, nowMs);

  const message = new ArrayBuffer(8);
  new DataView(message).setBigUint64(0, counter, false);

  const hmac = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, message));
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const mod = 10 ** p.digits;
  return String(bin % mod).padStart(p.digits, '0');
}
