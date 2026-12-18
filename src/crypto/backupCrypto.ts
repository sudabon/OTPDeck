import { parseVaultResult } from '../core/parseVault';
import type { Result, Vault } from '../core/types';
import { logger } from '../logging/logger';
import { fromBase64, toBase64 } from './base64';
import { assertKdfIterations, deriveKek, DEFAULT_KDF_ITERATIONS } from './kdf';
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
  assertKdfIterations(iterations);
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

export async function decryptBackup(
  text: string,
  password: string,
): Promise<Result<Vault, Failure>> {
  const result = await readBackup(text, password, false);
  // 既存の呼び出し元には従来のエラー分類を返す。
  if (!result.ok && result.error === 'UNSUPPORTED_VERSION')
    return { ok: false, error: 'NOT_BACKUP' };
  return result;
}

export function readBackupForRestore(text: string, password: string) {
  return readBackup(text, password, true);
}

async function readBackup(
  text: string,
  password: string,
  forRestore: boolean,
): Promise<Result<Vault, Failure> | { ok: false; error: 'UNSUPPORTED_VERSION' }> {
  let failure: Failure = 'NOT_BACKUP';
  try {
    const b = JSON.parse(text) as Backup;
    if (b.format !== 'totp-tree-backup') return { ok: false, error: failure };
    if (Number.isSafeInteger(b.version) && b.version > 1)
      return { ok: false, error: 'UNSUPPORTED_VERSION' };
    if (b.version !== 1) return { ok: false, error: failure };
    // 復元画面では識別子と版が一致すれば、ヘッダーの不備もファイルの破損として案内する。
    if (forRestore) failure = 'DECRYPT_FAILED';
    const { kdf, data } = b;
    if (
      !Number.isSafeInteger(b.exportedAt) ||
      kdf.name !== 'PBKDF2' ||
      kdf.hash !== 'SHA-256' ||
      typeof data.ct !== 'string'
    )
      return { ok: false, error: failure };
    assertKdfIterations(kdf.iterations);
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
      const result = parseVaultResult(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      );
      if (result.ok) return result;
      logger.error(new Error('Backup validation: ' + result.error.code, { cause: result.error }));
      if (forRestore && result.error.code === 'UNSUPPORTED_SCHEMA')
        return { ok: false, error: 'UNSUPPORTED_VERSION' };
    } finally {
      bytes.fill(0);
    }
  } catch {
    // JSON のパース例外には外部ファイルの内容が含まれ得る。
    if (failure === 'INVALID_CONTENT') logger.error('Backup validation: invalid JSON');
  }
  return { ok: false, error: failure };
}
