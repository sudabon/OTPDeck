import { parseVaultResult } from '../core/parseVault';
import type { Result, Vault } from '../core/types';
import { logger } from '../logging/logger';
import { fromBase64, toBase64 } from './base64';
import { assertKdfIterations, deriveKek, DEFAULT_KDF_ITERATIONS, MAX_KDF_ITERATIONS } from './kdf';
import type { VaultBlob } from './vaultCrypto';

type Backup = Pick<VaultBlob, 'kdf' | 'data'> & {
  format: 'totp-tree-backup';
  version: 1;
  exportedAt: number;
};
type Failure = 'NOT_BACKUP' | 'DECRYPT_FAILED' | 'INVALID_CONTENT' | 'UNEXPECTED_ERROR';
type RestoreFailure = Failure | 'UNSUPPORTED_VERSION' | 'CORRUPTED_BACKUP';
const encoder = new TextEncoder();
const additionalData = encoder.encode('totp-tree:v1:backup');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const { name } = error as { name?: unknown };
    if (typeof name === 'string' && name.length > 0) return name;
  }
  return 'UnknownError';
}

function isOperationError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'OperationError') ||
    errorName(error) === 'OperationError'
  );
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return fromBase64(value);
  } catch (error) {
    if (
      (error instanceof Error && error.message === 'Invalid Base64') ||
      errorName(error) === 'InvalidCharacterError'
    ) {
      return null;
    }
    throw error;
  }
}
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
  // 簡易 API ではバージョン超過やヘッダー破損を NOT_BACKUP にまとめて返す。
  if (!result.ok && (result.error === 'UNSUPPORTED_VERSION' || result.error === 'CORRUPTED_BACKUP'))
    return { ok: false, error: 'NOT_BACKUP' };
  return result as Result<Vault, Failure>;
}

export function readBackupForRestore(
  text: string,
  password: string,
): Promise<Result<Vault, RestoreFailure>> {
  return readBackup(text, password, true);
}

async function readBackup(
  text: string,
  password: string,
  forRestore: boolean,
): Promise<Result<Vault, RestoreFailure>> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, error: 'NOT_BACKUP' };
    logger.error(`Backup parse failed: ${errorName(error)}`);
    return { ok: false, error: 'UNEXPECTED_ERROR' };
  }
  if (!isRecord(raw) || raw.format !== 'totp-tree-backup') {
    return { ok: false, error: 'NOT_BACKUP' };
  }
  if (typeof raw.version === 'number' && Number.isSafeInteger(raw.version) && raw.version > 1) {
    return { ok: false, error: 'UNSUPPORTED_VERSION' };
  }
  if (raw.version !== 1) return { ok: false, error: 'NOT_BACKUP' };

  // 復元画面では識別子と版が一致すれば、ヘッダーの不備をパスワード誤りと区別して案内する。
  const headerFailure: RestoreFailure = forRestore ? 'CORRUPTED_BACKUP' : 'NOT_BACKUP';
  const { kdf, data } = raw;
  if (
    typeof raw.exportedAt !== 'number' ||
    !Number.isSafeInteger(raw.exportedAt) ||
    !isRecord(kdf) ||
    !isRecord(data) ||
    kdf.name !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256' ||
    typeof kdf.iterations !== 'number' ||
    !Number.isInteger(kdf.iterations) ||
    kdf.iterations < 1 ||
    kdf.iterations > MAX_KDF_ITERATIONS ||
    typeof kdf.salt !== 'string' ||
    typeof data.iv !== 'string' ||
    typeof data.ct !== 'string'
  ) {
    return { ok: false, error: headerFailure };
  }

  let salt: Uint8Array<ArrayBuffer> | null;
  let iv: Uint8Array<ArrayBuffer> | null;
  let ct: Uint8Array<ArrayBuffer> | null;
  try {
    salt = decodeBase64(kdf.salt);
    iv = decodeBase64(data.iv);
    ct = decodeBase64(data.ct);
  } catch (error) {
    logger.error(`Backup header decode failed: ${errorName(error)}`);
    return { ok: false, error: 'UNEXPECTED_ERROR' };
  }
  if (!salt || !iv || salt.length !== 16 || iv.length !== 12) {
    return { ok: false, error: headerFailure };
  }
  if (!ct) return { ok: false, error: forRestore ? 'CORRUPTED_BACKUP' : 'DECRYPT_FAILED' };

  let key: CryptoKey;
  try {
    key = await deriveKek(password, salt, kdf.iterations);
  } catch (error) {
    logger.error(`Backup key derivation failed: ${errorName(error)}`);
    return { ok: false, error: 'UNEXPECTED_ERROR' };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ct),
    );
  } catch (error) {
    if (isOperationError(error)) return { ok: false, error: 'DECRYPT_FAILED' };
    logger.error(`Backup decrypt failed: ${errorName(error)}`);
    return { ok: false, error: 'UNEXPECTED_ERROR' };
  }

  let parsed: unknown;
  try {
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (error) {
      // 例外のメッセージには外部ファイルの内容が含まれ得るため、段階と名前だけを記録する。
      logger.error(`Backup content parse failed: ${errorName(error)}`);
      if (error instanceof SyntaxError || error instanceof TypeError) {
        return { ok: false, error: 'INVALID_CONTENT' };
      }
      return { ok: false, error: 'UNEXPECTED_ERROR' };
    }
  } finally {
    bytes.fill(0);
  }

  let result: ReturnType<typeof parseVaultResult>;
  try {
    result = parseVaultResult(parsed);
  } catch (error) {
    logger.error(`Backup validate failed: ${errorName(error)}`);
    return { ok: false, error: 'UNEXPECTED_ERROR' };
  }
  if (result.ok) return result;
  logger.error(new Error('Backup validation: ' + result.error.code, { cause: result.error }));
  if (forRestore && result.error.code === 'UNSUPPORTED_SCHEMA') {
    return { ok: false, error: 'UNSUPPORTED_VERSION' };
  }
  return { ok: false, error: 'INVALID_CONTENT' };
}
