import { parseVaultResult } from '../core/parseVault';
import type { Vault } from '../core/types';
import { fromBase64, toBase64 } from './base64';
import { assertKdfIterations, DEFAULT_KDF_ITERATIONS, MAX_KDF_ITERATIONS, deriveKek } from './kdf';

type Bytes = Uint8Array<ArrayBuffer>;
interface Ciphertext {
  iv: string;
  ct: string;
}

export interface VaultBlob {
  format: 'totp-tree-vault';
  version: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  wrappedKey: Ciphertext;
  data: Ciphertext;
  rev: number;
  updatedAt: number;
}

export type Envelope = Pick<VaultBlob, 'kdf' | 'wrappedKey'>;

export class WrongPasswordError extends Error {
  override name = 'WrongPasswordError';
}
export class CorruptedVaultError extends Error {
  override name = 'CorruptedVaultError';
}
export class UnsupportedFormatError extends Error {
  override name = 'UnsupportedFormatError';
}
export class KdfLimitError extends Error {
  override name = 'KdfLimitError';
}

export class VaultDataError extends CorruptedVaultError {
  override name = 'VaultDataError';
  constructor(readonly stage: 'decrypt' | 'json' | 'schema') {
    super(`Vault data: ${stage}`);
  }
}

const encoder = new TextEncoder();
const keyAAD = encoder.encode('totp-tree:v1:key');
const dataAAD = encoder.encode('totp-tree:v1:data');

export function assertVaultBlob(value: unknown): asserts value is VaultBlob {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CorruptedVaultError();
  const blob = value as Partial<VaultBlob>;
  if (
    blob.format === 'totp-tree-vault' &&
    typeof blob.version === 'number' &&
    Number.isSafeInteger(blob.version) &&
    blob.version > 1
  ) {
    throw new UnsupportedFormatError();
  }
  if (blob.format !== 'totp-tree-vault' || blob.version !== 1) throw new CorruptedVaultError();
  const { kdf, rev, data, wrappedKey } = blob;
  if (
    !kdf ||
    kdf.name !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256' ||
    // 既存ボールトは符号なし 32 ビットの範囲まで受け付ける。MAX_KDF_ITERATIONS を超える場合は unwrap で利用者の承認を求める。
    !Number.isSafeInteger(kdf.iterations) ||
    kdf.iterations < 1 ||
    kdf.iterations > 0xffffffff ||
    typeof kdf.salt !== 'string' ||
    typeof data?.ct !== 'string' ||
    typeof data.iv !== 'string' ||
    typeof wrappedKey?.ct !== 'string' ||
    typeof wrappedKey.iv !== 'string' ||
    rev === undefined ||
    !Number.isSafeInteger(rev) ||
    rev < 1 ||
    !Number.isSafeInteger(blob.updatedAt)
  ) {
    throw new CorruptedVaultError();
  }
}

function decode(value: string, length?: number): Bytes {
  try {
    const bytes = fromBase64(value);
    if (length !== undefined && bytes.length !== length) throw new CorruptedVaultError();
    return bytes;
  } catch {
    throw new CorruptedVaultError();
  }
}

export function importDek(bytes: Bytes): Promise<CryptoKey> {
  if (bytes.length !== 32) throw new CorruptedVaultError();
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(key: CryptoKey, bytes: Bytes, additionalData: Bytes): Promise<Ciphertext> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, bytes);
  return { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

async function open(key: CryptoKey, data: Ciphertext, additionalData: Bytes): Promise<Bytes> {
  const iv = decode(data.iv, 12);
  const ct = decode(data.ct);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ct);
  return new Uint8Array(plain);
}

async function wrap(rawDek: Bytes, password: string, iterations: number): Promise<Envelope> {
  assertKdfIterations(iterations);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriveKek(password, salt, iterations);
  return {
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
    wrappedKey: await seal(kek, rawDek, keyAAD),
  };
}

async function unwrap(blob: VaultBlob, password: string): Promise<Bytes> {
  assertVaultBlob(blob);
  const { iterations } = blob.kdf;
  const salt = decode(blob.kdf.salt, 16);
  // 反復回数が上限を超える場合は破損や改ざんの可能性があるため、利用者が明示的に承認したときだけ導出する。
  if (
    iterations > MAX_KDF_ITERATIONS &&
    (typeof globalThis.confirm !== 'function' ||
      !globalThis.confirm(
        `鍵の導出に必要な反復回数（${iterations}回）が上限を超えています。データが破損または改ざんされている可能性があり、処理には長時間かかります。心当たりがある場合のみ続行してください。続行しますか？`,
      ))
  )
    throw new KdfLimitError();
  const kek = await deriveKek(password, salt, iterations);
  try {
    return await open(kek, blob.wrappedKey, keyAAD);
  } catch (error) {
    if (
      (error instanceof DOMException && error.name === 'OperationError') ||
      (typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'OperationError')
    )
      throw new WrongPasswordError();
    throw new CorruptedVaultError();
  }
}

export async function encryptVaultData(vault: Vault, dek: CryptoKey): Promise<Ciphertext> {
  const bytes = encoder.encode(JSON.stringify(vault));
  try {
    return await seal(dek, bytes, dataAAD);
  } finally {
    bytes.fill(0);
  }
}

export async function decryptVaultData(data: Ciphertext, dek: CryptoKey): Promise<Vault> {
  let bytes: Bytes | undefined;
  let stage: VaultDataError['stage'] = 'decrypt';
  let result: ReturnType<typeof parseVaultResult>;
  try {
    bytes = await open(dek, data, dataAAD);
    stage = 'json';
    const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    stage = 'schema';
    result = parseVaultResult(raw);
  } catch {
    // パーサーの例外には平文が含まれ得るため、失敗した段階だけを伝える。
    throw new VaultDataError(stage);
  } finally {
    bytes?.fill(0);
  }
  if (result.ok) return result.value;
  const error =
    result.error.code === 'UNSUPPORTED_SCHEMA'
      ? new UnsupportedFormatError('Unsupported vault schema')
      : new VaultDataError('schema');
  error.message += ' (' + result.error.code + ')';
  error.cause = result.error;
  throw error;
}

export async function createVaultBlob(
  password: string,
  vault: Vault,
  iterations = DEFAULT_KDF_ITERATIONS,
): Promise<VaultBlob> {
  const rawDek = crypto.getRandomValues(new Uint8Array(32));
  try {
    const envelope = await wrap(rawDek, password, iterations);
    const data = await encryptVaultData(vault, await importDek(rawDek));
    return {
      format: 'totp-tree-vault',
      version: 1,
      ...envelope,
      data,
      rev: 1,
      updatedAt: Date.now(),
    };
  } finally {
    rawDek.fill(0);
  }
}

// 成功時の rawDek は呼び出し元が session 保存後にゼロで上書きする。
export async function unlockVaultBlob(blob: VaultBlob, password: string) {
  const rawDek = await unwrap(blob, password);
  try {
    const dek = await importDek(rawDek);
    const vault = await decryptVaultData(blob.data, dek);
    return { rawDek, dek, vault };
  } catch (error) {
    rawDek.fill(0);
    throw error;
  }
}

export async function rewrapDek(
  blob: VaultBlob,
  current: string,
  next: string,
  iterations = DEFAULT_KDF_ITERATIONS,
): Promise<Envelope> {
  const rawDek = await unwrap(blob, current);
  try {
    return await wrap(rawDek, next, iterations);
  } finally {
    rawDek.fill(0);
  }
}

export async function verifyVaultPassword(blob: VaultBlob, password: string): Promise<boolean> {
  try {
    const rawDek = await unwrap(blob, password);
    rawDek.fill(0);
    return true;
  } catch (error) {
    if (error instanceof WrongPasswordError) return false;
    throw error;
  }
}
