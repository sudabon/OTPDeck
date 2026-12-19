import { expect, test, vi } from 'vitest';
import { addEntry, createEmptyVault, createFolder } from '../../src/core/tree';
import { ROOT_ID } from '../../src/core/types';
import { toBase64, fromBase64 } from '../../src/crypto/base64';
import { deriveKek } from '../../src/crypto/kdf';
import { encryptBackup } from '../../src/crypto/backupCrypto';
import { errorMessage } from '../../src/ui/store';
import {
  CorruptedVaultError,
  KdfLimitError,
  UnsupportedFormatError,
  VaultDataError,
  WrongPasswordError,
  assertVaultBlob,
  createVaultBlob,
  decryptVaultData,
  encryptVaultData,
  rewrapDek,
  unlockVaultBlob,
  verifyVaultPassword,
} from '../../src/crypto/vaultCrypto';

const password = 'test-vault-passphrase';
const vault = createEmptyVault();
const create = () => createVaultBlob(password, vault, 1000);

test('旧版で保存できた反復回数は読み込み時の形式検証で拒否しない', async () => {
  const blob = await create();
  blob.kdf.iterations = 0xffffffff;
  expect(() => assertVaultBlob(blob)).not.toThrow();
  blob.kdf.iterations++;
  expect(() => assertVaultBlob(blob)).toThrow(CorruptedVaultError);
});

test('新規ボールトとバックアップは同じ反復回数の上限を持つ', async () => {
  const iterations = 10_000_001;
  await expect(createVaultBlob(password, vault, iterations)).rejects.toThrow(RangeError);
  await expect(encryptBackup(vault, password, { iterations })).rejects.toThrow(RangeError);
});

test('上限超過の旧版ボールトは明示的な同意なしに鍵を導出しない', async () => {
  const blob = await create();
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  const derive = vi.spyOn(crypto.subtle, 'deriveKey');
  try {
    blob.kdf.iterations = 10_000_001;
    await expect(unlockVaultBlob(blob, password)).rejects.toBeInstanceOf(KdfLimitError);
    await expect(verifyVaultPassword(blob, password)).rejects.toBeInstanceOf(KdfLimitError);
    await expect(rewrapDek(blob, password, 'next')).rejects.toBeInstanceOf(KdfLimitError);
    expect(derive).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('10000001'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('破損または改ざん'));
    expect(confirm).not.toHaveBeenCalledWith(expect.stringContaining('旧版'));
    expect(JSON.stringify(confirm.mock.calls)).not.toContain(password);
  } finally {
    derive.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('復号、JSON、スキーマの失敗を区別し、平文を例外に残さない', async () => {
  const blob = await create();
  const { dek } = await unlockVaultBlob(blob, password);
  const enc = new TextEncoder();
  const messages = new Set<string>();
  for (const [stage, text] of [
    ['decrypt', null],
    ['json', 'private-account is not JSON'],
    ['schema', '{"name":"private-account"}'],
  ] as const) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct =
      text === null
        ? ''
        : toBase64(
            new Uint8Array(
              await crypto.subtle.encrypt(
                { name: 'AES-GCM', iv, additionalData: enc.encode('totp-tree:v1:data') },
                dek,
                enc.encode(text),
              ),
            ),
          );
    const error = await decryptVaultData({ iv: toBase64(iv), ct }, dek).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VaultDataError);
    expect(error).toMatchObject({
      name: 'VaultDataError',
      stage,
      message: expect.stringContaining(stage),
    });
    expect(String(error)).not.toContain('private-account');
    if (stage === 'schema') {
      expect(error).toHaveProperty('cause', { code: 'INVALID_FIELD', field: 'schemaVersion' });
    } else {
      expect(error).not.toHaveProperty('cause');
    }
    messages.add(errorMessage(error));
  }
  expect(messages.size).toBe(3);
});

test('復号したボールト内の不正な OTP を破損として扱う', async () => {
  const data = addEntry(
    vault,
    ROOT_ID,
    {
      name: 'test',
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
    },
    undefined,
    { genId: () => 'entry' },
  );
  if (!data.ok || data.value.nodes.entry?.kind !== 'entry') throw new Error();
  data.value.nodes.entry.otp.period = 0;
  const blob = await createVaultBlob(password, data.value, 1000);
  await expect(unlockVaultBlob(blob, password)).rejects.toMatchObject({
    name: 'VaultDataError',
    stage: 'schema',
    cause: { code: 'INVALID_FIELD', field: 'otp.period' },
  });
});

test('新しい内部スキーマは未対応の形式として区別する', async () => {
  const blob = await createVaultBlob(
    password,
    Object.assign(createEmptyVault(), { schemaVersion: 2 }),
    1000,
  );
  await expect(unlockVaultBlob(blob, password)).rejects.toBeInstanceOf(UnsupportedFormatError);
});

test('保存形式とロック解除、ボールトごとの乱数', async () => {
  const blob = await create();
  expect(Object.keys(blob).sort()).toEqual([
    'data',
    'format',
    'kdf',
    'rev',
    'updatedAt',
    'version',
    'wrappedKey',
  ]);
  expect(blob).toMatchObject({
    format: 'totp-tree-vault',
    version: 1,
    rev: 1,
    updatedAt: expect.any(Number),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 1000 },
  });
  expect(fromBase64(blob.kdf.salt)).toHaveLength(16);
  for (const item of [blob.wrappedKey, blob.data]) expect(fromBase64(item.iv)).toHaveLength(12);
  const result = await unlockVaultBlob(blob, password);
  expect(result.vault).toEqual(vault);
  expect(result.dek.extractable).toBe(false);
  expect(result.rawDek).toHaveLength(32);
  const other = await create();
  expect(other.kdf.salt).not.toBe(blob.kdf.salt);
  expect((await unlockVaultBlob(other, password)).rawDek).not.toEqual(result.rawDek);
});

test('誤ったパスワード、未対応バージョン、破損形式を区別して拒否する', async () => {
  const blob = await create();
  await expect(unlockVaultBlob(blob, 'wrong')).rejects.toBeInstanceOf(WrongPasswordError);
  await expect(
    unlockVaultBlob(Object.assign({}, blob, { version: 2 }), password),
  ).rejects.toBeInstanceOf(UnsupportedFormatError);
  for (const broken of [
    null,
    'invalid',
    [],
    {},
    Object.assign({}, blob, { format: 'unknown' }),
    Object.assign({}, blob, { version: 0 }),
    Object.assign({}, blob, { version: '2' }),
  ]) {
    expect(() => assertVaultBlob(broken)).toThrow(CorruptedVaultError);
  }
});

test('kdf の salt や反復回数を改ざんしたボールトは復号に失敗する', async () => {
  const blob = await create();
  const tamperedSalt = fromBase64(blob.kdf.salt);
  tamperedSalt[0] = (tamperedSalt[0]! ^ 0xff) & 0xff;
  await expect(
    unlockVaultBlob({ ...blob, kdf: { ...blob.kdf, salt: toBase64(tamperedSalt) } }, password),
  ).rejects.toBeInstanceOf(WrongPasswordError);

  await expect(
    unlockVaultBlob(
      { ...blob, kdf: { ...blob.kdf, iterations: blob.kdf.iterations + 1 } },
      password,
    ),
  ).rejects.toBeInstanceOf(WrongPasswordError);
});

test.each(['ct', 'iv'] as const)(
  '不正な Base64 の %s はパスワード違いと区別する',
  async (field) => {
    for (const part of ['data', 'wrappedKey'] as const) {
      const blob = await create();
      blob[part][field] = '!!!!';
      await expect(unlockVaultBlob(blob, password)).rejects.toBeInstanceOf(CorruptedVaultError);
    }
  },
);

test.each(['ct', 'iv'] as const)('data と wrappedKey の %s の改ざんを検出する', async (field) => {
  for (const part of ['data', 'wrappedKey'] as const) {
    const blob = await create();
    const bytes = fromBase64(blob[part][field]);
    bytes[0] = bytes[0]! ^ 1;
    blob[part][field] = toBase64(bytes);
    await expect(unlockVaultBlob(blob, password)).rejects.toBeInstanceOf(
      part === 'data' ? CorruptedVaultError : WrongPasswordError,
    );
  }
});

test('同じ鍵と平文でも IV と暗号文が変わる', async () => {
  const blob = await create();
  const { dek } = await unlockVaultBlob(blob, password);
  const data = await encryptVaultData(vault, dek);
  expect(data.iv).not.toBe(blob.data.iv);
  expect(data.ct).not.toBe(blob.data.ct);
  expect(await decryptVaultData(data, dek)).toEqual(vault);
});

test('同じ KEK でも data 用の追加認証データでは wrappedKey を復号できない', async () => {
  const blob = await create();
  const key = await deriveKek(password, fromBase64(blob.kdf.salt), 1000);
  const iv = fromBase64(blob.wrappedKey.iv);
  const ct = fromBase64(blob.wrappedKey.ct);
  const decrypt = (aad: string) =>
    crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
      key,
      ct,
    );
  expect((await decrypt('totp-tree:v1:key')).byteLength).toBe(32);
  await expect(decrypt('totp-tree:v1:data')).rejects.toThrow();
});

test('包み直しで data と DEK を保ち、旧パスワードを無効にする', async () => {
  const blob = await create();
  const before = await unlockVaultBlob(blob, password);
  const next = { ...blob, ...(await rewrapDek(blob, password, 'next password', 1000)) };
  expect(next.data).toEqual(blob.data);
  expect(next.kdf.salt).not.toBe(blob.kdf.salt);
  expect(next.wrappedKey.iv).not.toBe(blob.wrappedKey.iv);
  await expect(unlockVaultBlob(next, password)).rejects.toBeInstanceOf(WrongPasswordError);
  expect((await unlockVaultBlob(next, 'next password')).rawDek).toEqual(before.rawDek);
});

test('保存内容にパスワード、鍵、ツリーの平文が残らない', async () => {
  const folder = createFolder(vault, ROOT_ID, '日本語のフォルダ', undefined, undefined, {
    genId: () => 'folder-id',
  });
  if (!folder.ok) throw new Error();
  const entry = addEntry(folder.value, 'folder-id', {
    name: 'private-entry',
    issuer: 'test-issuer',
    account: 'test-account',
    note: 'private-note',
    otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
  });
  if (!entry.ok) throw new Error();
  const blob = await createVaultBlob(password, entry.value, 1000);
  const { rawDek, vault: restored } = await unlockVaultBlob(blob, password);
  expect(restored).toEqual(entry.value);
  const dump = JSON.stringify(blob);
  for (const value of [
    '日本語のフォルダ',
    'folder-id',
    'private-entry',
    'test-issuer',
    'test-account',
    'private-note',
    'JBSWY3DPEHPK3PXP',
    password,
    toBase64(rawDek),
  ]) {
    expect(dump).not.toContain(value);
  }
});
