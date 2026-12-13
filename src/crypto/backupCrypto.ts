import { normalizeBase32 } from '../core/base32';
import { assertInvariants } from '../core/tree';
import type { Result, Vault } from '../core/types';
import { fromBase64, toBase64 } from './base64';
import { deriveKek, DEFAULT_KDF_ITERATIONS } from './kdf';
import type { VaultBlob } from './vaultCrypto';

type Backup = Pick<VaultBlob, 'kdf' | 'data'> & {
  format: 'totp-tree-backup';
  version: 1;
  exportedAt: number;
};
type Failure = 'NOT_BACKUP' | 'DECRYPT_FAILED' | 'INVALID_CONTENT';
const encoder = new TextEncoder();
const additionalData = encoder.encode('totp-tree:v1:backup');
export async function encryptBackup(
  vault: Vault,
  password: string,
  { iterations = DEFAULT_KDF_ITERATIONS } = {},
): Promise<Backup> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKek(password, salt, iterations);
  const bytes = encoder.encode(JSON.stringify(vault));
  try {
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, bytes);
    return {
      format: 'totp-tree-backup',
      version: 1,
      exportedAt: Date.now(),
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
      data: { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) },
    };
  } finally {
    bytes.fill(0);
  }
}

function validContent(v: Vault) {
  if (v.schemaVersion !== 1 || Array.isArray(v.nodes)) return false;
  for (const n of Object.values(v.nodes)) {
    if (
      typeof n.id !== 'string' ||
      !n.id ||
      n.id in Object.prototype ||
      typeof n.name !== 'string' ||
      !Number.isFinite(n.createdAt) ||
      !Number.isFinite(n.updatedAt) ||
      (n.deletedAt !== undefined && !Number.isFinite(n.deletedAt)) ||
      (n.parentId !== null && typeof n.parentId !== 'string') ||
      (n.deletedFrom !== undefined && typeof n.deletedFrom !== 'string')
    )
      return false;
    if (n.kind === 'folder') {
      if (
        !Array.isArray(n.children) ||
        !n.children.every((id) => typeof id === 'string') ||
        (n.envTag !== undefined && !['prod', 'stg', 'dev', 'other'].includes(n.envTag))
      )
        return false;
    } else {
      if (
        n.kind !== 'entry' ||
        [n.issuer, n.account, n.note, n.sourceOrigin].some(
          (s) => s !== undefined && typeof s !== 'string',
        ) ||
        (n.lastUsedAt !== undefined && !Number.isFinite(n.lastUsedAt))
      )
        return false;
      const { secret, algorithm, digits, period } = n.otp;
      const normalized = normalizeBase32(secret);
      if (
        !normalized.ok ||
        !normalized.value ||
        !['SHA1', 'SHA256', 'SHA512'].includes(algorithm) ||
        ![6, 7, 8].includes(digits) ||
        !Number.isSafeInteger(period) ||
        period < 1
      )
        return false;
    }
  }
  assertInvariants(v);
  return true;
}

export async function decryptBackup(
  text: string,
  password: string,
): Promise<Result<Vault, Failure>> {
  let failure: Failure = 'NOT_BACKUP';
  try {
    const b = JSON.parse(text) as Backup;
    const { kdf, data } = b;
    if (
      b.format !== 'totp-tree-backup' ||
      b.version !== 1 ||
      !Number.isSafeInteger(b.exportedAt) ||
      kdf.name !== 'PBKDF2' ||
      kdf.hash !== 'SHA-256' ||
      !Number.isInteger(kdf.iterations) ||
      kdf.iterations < 1 ||
      kdf.iterations > 10000000 ||
      typeof data.ct !== 'string'
    )
      return { ok: false, error: failure };
    const salt = fromBase64(kdf.salt),
      iv = fromBase64(data.iv);
    if (salt.length !== 16 || iv.length !== 12) return { ok: false, error: failure };
    failure = 'DECRYPT_FAILED';
    const key = await deriveKek(password, salt, kdf.iterations);
    const bytes = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData },
        key,
        fromBase64(data.ct),
      ),
    );
    failure = 'INVALID_CONTENT';
    try {
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Vault;
      if (validContent(value)) return { ok: true, value };
    } finally {
      bytes.fill(0);
    }
  } catch {
    /* 外部ファイルの内容や例外を呼び出し側に渡さない */
  }
  return { ok: false, error: failure };
}
