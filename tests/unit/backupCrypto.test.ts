import { expect, test, vi } from 'vitest';
import { createEmptyVault, createFolder, addEntry } from '../../src/core/tree';
import { encryptBackup, decryptBackup, readBackupForRestore } from '../../src/crypto/backupCrypto';
import { deriveKek } from '../../src/crypto/kdf';
import { fromBase64, toBase64 } from '../../src/crypto/base64';
const secret = 'JBSWY3DPEHPK3PXP';
const folder = createFolder(createEmptyVault(), 'root', 'folder-private', undefined, undefined, {
  genId: () => 'f',
});
if (!folder.ok) throw Error();
const r = addEntry(
  folder.value,
  'f',
  {
    issuer: 'issuer-private',
    account: 'account-private',
    name: 'entry-private',
    otp: { secret, algorithm: 'SHA1', digits: 6, period: 30 },
  },
  undefined,
  { genId: () => 'e' },
);
if (!r.ok) throw Error();
const vault = r.value;
const seal = (v = vault) => encryptBackup(v, 'password', { iterations: 1000 });
const read = (obj: unknown, password = 'password') => decryptBackup(JSON.stringify(obj), password);
test('毎回独立した暗号化、平文なし、往復', async () => {
  const a = await seal(),
    b = await seal();
  expect(a).toMatchObject({
    format: 'totp-tree-backup',
    version: 1,
    exportedAt: expect.any(Number),
    kdf: { iterations: 1000 },
  });
  for (const s of [
    'wrappedKey',
    '"rev"',
    secret,
    'folder-private',
    'entry-private',
    'issuer-private',
    'account-private',
  ])
    expect(JSON.stringify(a)).not.toContain(s);
  expect(a.kdf.salt).not.toBe(b.kdf.salt);
  expect(a.data.iv).not.toBe(b.data.iv);
  expect(a.data.ct).not.toBe(b.data.ct);
  expect(await read(a)).toEqual({ ok: true, value: vault });
});
test('誤パスワード、改ざん、異なる AAD', async () => {
  const a = await seal();
  const fail = { ok: false, error: 'DECRYPT_FAILED' };
  expect(await read(a, 'wrong')).toEqual(fail);
  a.data.ct = (a.data.ct.startsWith('A') ? 'B' : 'A') + a.data.ct.slice(1);
  expect(await read(a)).toEqual(fail);
  const key = await deriveKek('password', fromBase64(a.kdf.salt), 1000);
  const enc = new TextEncoder();
  a.data.ct = toBase64(
    new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: fromBase64(a.data.iv),
          additionalData: enc.encode('totp-tree:v1:data'),
        },
        key,
        enc.encode(JSON.stringify(vault)),
      ),
    ),
  );
  expect(await read(a)).toEqual(fail);
});
test('kdf の salt や反復回数を改ざんしたバックアップは復号に失敗する', async () => {
  const a = await seal();
  const fail = { ok: false, error: 'DECRYPT_FAILED' };
  const tamperedSalt = fromBase64(a.kdf.salt);
  tamperedSalt[0] = (tamperedSalt[0]! ^ 0xff) & 0xff;
  const withTamperedSalt = { ...a, kdf: { ...a.kdf, salt: toBase64(tamperedSalt) } };
  const withTamperedIter = { ...a, kdf: { ...a.kdf, iterations: a.kdf.iterations + 1 } };

  expect(await read(withTamperedSalt)).toEqual(fail);
  expect(await read(withTamperedIter)).toEqual(fail);
  expect(await readBackupForRestore(JSON.stringify(withTamperedSalt), 'password')).toEqual(fail);
  expect(await readBackupForRestore(JSON.stringify(withTamperedIter), 'password')).toEqual(fail);
});
test('形式検証', async () => {
  const a = await seal(),
    fail = { ok: false, error: 'NOT_BACKUP' };
  expect(await decryptBackup('{', '')).toEqual(fail);
  for (const patch of [
    { version: 2 },
    { format: 'totp-tree-vault' },
    { data: { ...a.data, iv: '' } },
    ...[{ iterations: 0 }, { iterations: 10000001 }, { salt: '' }].map((p) => ({
      kdf: { ...a.kdf, ...p },
    })),
  ])
    expect(await read({ ...a, ...patch })).toEqual(fail);
});
test('復元時は形式と版が一致するヘッダーの破損をファイル破損として扱う', async () => {
  const a = await seal();
  for (const patch of [
    { exportedAt: null },
    { kdf: null },
    { kdf: { ...a.kdf, iterations: 0 } },
    { kdf: { ...a.kdf, iterations: 10000001 } },
    { kdf: { ...a.kdf, salt: '!' } },
    { kdf: { ...a.kdf, salt: '' } },
    { data: { ...a.data, iv: '!' } },
    { data: { ...a.data, iv: '' } },
    { data: { ...a.data, ct: '!' } },
    { data: { ...a.data, ct: null } },
  ]) {
    const text = JSON.stringify({ ...a, ...patch });
    expect(await readBackupForRestore(text, 'password')).toEqual({
      ok: false,
      error: 'CORRUPTED_BACKUP',
    });
  }
});
test('復元時はボールトの新しい内部スキーマと破損を区別する', async () => {
  const blob = await seal(Object.assign(structuredClone(vault), { schemaVersion: 2 }));
  expect(await readBackupForRestore(JSON.stringify(blob), 'password')).toEqual({
    ok: false,
    error: 'UNSUPPORTED_VERSION',
  });
  expect(await read(blob)).toEqual({ ok: false, error: 'INVALID_CONTENT' });
});

test('バックアップの検証理由を記録し、任意の ID や値を出力しない', async () => {
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const v = structuredClone(vault);
    const e = v.nodes.e!;
    if (e.kind !== 'entry') throw Error();
    e.otp.period = 0;
    const id = 'account-private';
    delete v.nodes.e;
    v.nodes[id] = { ...e, id };
    expect(await read(await seal(v))).toEqual({ ok: false, error: 'INVALID_CONTENT' });
    expect(output).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('INVALID_FIELD'),
        cause: expect.objectContaining({ field: 'otp.period' }),
      }),
    );
    const logged = JSON.stringify(output.mock.calls);
    for (const value of [id, 'folder-private', 'issuer-private', 'entry-private', secret]) {
      expect(logged).not.toContain(value);
    }
  } finally {
    output.mockRestore();
  }
});

test('不正な復号内容', async () => {
  for (const change of [
    { schemaVersion: 2 },
    { parentId: 'f' },
    { secret: '!' },
    { period: 0 },
    { algorithm: 'SHA2' },
    { digits: 5 },
  ]) {
    const v = structuredClone(vault);
    const e = v.nodes.e!;
    if (e.kind !== 'entry') throw Error();
    Object.assign(
      'schemaVersion' in change ? v : 'parentId' in change ? v.nodes.f! : e.otp,
      change,
    );
    expect(await read(await seal(v))).toEqual({ ok: false, error: 'INVALID_CONTENT' });
  }
});

test.each(['__proto__', 'constructor', 'toString'])(
  'キーと id が一致しても予約名 %s を拒否する',
  async (id) => {
    const v = structuredClone(vault);
    const parent = v.nodes.f!;
    if (parent.kind !== 'folder') throw Error();
    parent.children = [id];
    v.nodes = { ...v.nodes, [id]: { ...v.nodes.e!, id } };
    delete v.nodes.e;
    expect(await read(await seal(v))).toEqual({ ok: false, error: 'INVALID_CONTENT' });
  },
);

test('不正な形のノード（共通・フォルダ・エントリ）を含むバックアップを拒否する', async () => {
  const cases: Array<(v: typeof vault) => void> = [
    // 共通フィールド不正
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).id = '';
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).id = 'toString';
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).name = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).createdAt = null;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).updatedAt = 'invalid';
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).deletedAt = 'invalid';
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).parentId = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).deletedFrom = 123;
    },
    // フォルダフィールド不正
    (v) => {
      (v.nodes.f as unknown as Record<string, unknown>).children = 'not-an-array';
    },
    (v) => {
      (v.nodes.f as unknown as Record<string, unknown>).children = [123];
    },
    (v) => {
      (v.nodes.f as unknown as Record<string, unknown>).envTag = 'unknown';
    },
    // エントリフィールド不正
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).kind = 'unknown';
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).issuer = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).account = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).note = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).sourceOrigin = 123;
    },
    (v) => {
      (v.nodes.e as unknown as Record<string, unknown>).lastUsedAt = 'not-a-number';
    },
    (v) => {
      (v.nodes.e as unknown as { otp: { period: number } }).otp.period = 1e20;
    },
  ];

  for (const mutate of cases) {
    const v = structuredClone(vault);
    mutate(v);
    expect(await read(await seal(v))).toEqual({ ok: false, error: 'INVALID_CONTENT' });
  }
});

test('鍵導出時の OperationError はパスワード違いとして扱わない', async () => {
  const a = await seal();
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  const deriveSpy = vi
    .spyOn(crypto.subtle, 'deriveKey')
    .mockRejectedValueOnce(new DOMException('secret-payload-leak', 'OperationError'));
  try {
    expect(await readBackupForRestore(JSON.stringify(a), 'password')).toEqual({
      ok: false,
      error: 'UNEXPECTED_ERROR',
    });
    expect(output).toHaveBeenCalledExactlyOnceWith('Backup key derivation failed: OperationError');
  } finally {
    deriveSpy.mockRestore();
    output.mockRestore();
  }
});

test('復号時の OperationError 以外の例外は UNEXPECTED_ERROR とし、段階と名前だけを記録する', async () => {
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  const decryptSpy = vi
    .spyOn(crypto.subtle, 'decrypt')
    .mockRejectedValueOnce(new DOMException('secret-payload-leak', 'NotSupportedError'));
  try {
    const a = await seal();
    expect(await readBackupForRestore(JSON.stringify(a), 'password')).toEqual({
      ok: false,
      error: 'UNEXPECTED_ERROR',
    });
    expect(output).toHaveBeenCalledWith('Backup decrypt failed: NotSupportedError');
    expect(JSON.stringify(output.mock.calls)).not.toContain('secret-payload-leak');
  } finally {
    decryptSpy.mockRestore();
    output.mockRestore();
  }
});

test.each([
  ['JSON', new TextEncoder().encode('{not-json-secret-value'), 'SyntaxError'],
  ['UTF-8', new Uint8Array([0xff]), 'TypeError'],
] as const)(
  '復号後の不正な %s は INVALID_CONTENT とし、段階と名前だけを記録する',
  async (_, bytes, name) => {
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const a = await seal();
      const key = await deriveKek('password', fromBase64(a.kdf.salt), 1000);
      const enc = new TextEncoder();
      a.data.ct = toBase64(
        new Uint8Array(
          await crypto.subtle.encrypt(
            {
              name: 'AES-GCM',
              iv: fromBase64(a.data.iv),
              additionalData: enc.encode('totp-tree:v1:backup'),
            },
            key,
            bytes,
          ),
        ),
      );
      expect(await readBackupForRestore(JSON.stringify(a), 'password')).toEqual({
        ok: false,
        error: 'INVALID_CONTENT',
      });
      expect(output).toHaveBeenCalledExactlyOnceWith(`Backup content parse failed: ${name}`);
    } finally {
      output.mockRestore();
    }
  },
);

test('検証段階の予期しない例外は UNEXPECTED_ERROR とし、例外メッセージを出さない', async () => {
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const b = await seal();
    const origParse = JSON.parse;
    let parseCount = 0;
    const parseSpy = vi.spyOn(JSON, 'parse').mockImplementation((...args) => {
      parseCount++;
      if (parseCount === 2) {
        return new Proxy(
          {},
          {
            get() {
              throw new TypeError('internal-secret-leak');
            },
          },
        );
      }
      return origParse(...args);
    });
    try {
      expect(await readBackupForRestore(JSON.stringify(b), 'password')).toEqual({
        ok: false,
        error: 'UNEXPECTED_ERROR',
      });
    } finally {
      parseSpy.mockRestore();
    }
    expect(output).toHaveBeenCalledWith('Backup validate failed: TypeError');
    expect(JSON.stringify(output.mock.calls)).not.toContain('internal-secret-leak');
    expect(JSON.stringify(output.mock.calls)).not.toContain('invalid JSON');
  } finally {
    output.mockRestore();
  }
});
