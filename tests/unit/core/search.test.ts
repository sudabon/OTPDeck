import { describe, expect, test } from 'vitest';
import { search } from '../../../src/core/search';
import {
  addEntry,
  createEmptyVault,
  createFolder,
  trash,
  updateEntry,
  type TreeContext,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

function makeSeqCtx(): () => TreeContext {
  let id = 1;
  let now = 1000;
  return () => ({ now: now++, genId: () => `n${id++}` });
}

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Unexpected error: ${res.error.code}`);
  return res.value;
}

describe('search', () => {
  test('AND 検索・パス付与・account/issuer 一致・大文字小文字無視・項目またぎ防止・空語・ゴミ箱除外', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: サービスA -> n2: prod -> n3: admin
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx()));
    v = unwrap(createFolder(v, 'n1', 'prod', undefined, 'prod', ctx()));
    v = unwrap(addEntry(v, 'n2', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));

    // n4: acme entry
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        { name: 'Admin', otp: SAMPLE_OTP, account: 'john@example.com', issuer: 'ACME Co' },
        undefined,
        ctx(),
      ),
    );

    // n5: folder 'ab' -> n6: entry 'cd'
    v = unwrap(createFolder(v, ROOT_ID, 'ab', undefined, undefined, ctx()));
    v = unwrap(addEntry(v, 'n5', { name: 'cd', otp: SAMPLE_OTP }, undefined, ctx()));

    // n7: trashed entry 'admin', n8: trashed folder -> n9: entry 'admin'
    v = unwrap(addEntry(v, ROOT_ID, { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(createFolder(v, ROOT_ID, 'trash-dir', undefined, undefined, ctx()));
    v = unwrap(addEntry(v, 'n8', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(trash(v, ['n7', 'n8'], ctx()));

    // 階層をまたいだ略記
    const hitAbbr = search(v, 'a pr adm');
    expect(hitAbbr).toHaveLength(1);
    expect(hitAbbr[0]?.entry.id).toBe('n3');
    expect(hitAbbr[0]?.path).toEqual(['サービスA', 'prod']);

    // 一部の語だけが一致 -> 不一致
    expect(search(v, 'adm stg')).toEqual([]);

    // account と issuer への一致
    const hitAccountIssuer = search(v, 'acme john');
    expect(hitAccountIssuer.map((h) => h.entry.id)).toEqual(['n4']);

    // 大文字小文字を区別しない（かつゴミ箱のエントリ n7・n9 は含まれない）
    const hitCase = search(v, 'ADMIN');
    expect(hitCase.map((h) => h.entry.id)).toEqual(['n3', 'n4']);

    // 語は項目をまたがない（フォルダ ab + エントリ cd は bc に一致しない）
    expect(search(v, 'bc')).toEqual([]);

    // 空・空白だけの検索語
    expect(search(v, '')).toEqual([]);
    expect(search(v, '   \t\n  ')).toEqual([]);
  });

  test('結果の並び順: エントリ名先頭一致 > 最終使用時刻降順（未使用最後） > ツリー表示順', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());

    // n1: folder 'admin-tools' -> n2: entry 'viewer' (path matches 'admin', NOT name prefix)
    v = unwrap(createFolder(v, ROOT_ID, 'admin-tools', undefined, undefined, ctx()));
    v = unwrap(addEntry(v, 'n1', { name: 'viewer', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(updateEntry(v, 'n2', { lastUsedAt: 999999 }, ctx()));

    // n3: folder 'ops' -> n4: admin (unused), n5: admin (used 200), n6: admin (used 500), n7: admin (unused)
    v = unwrap(createFolder(v, ROOT_ID, 'ops', undefined, undefined, ctx()));
    v = unwrap(addEntry(v, 'n3', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(addEntry(v, 'n3', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(addEntry(v, 'n3', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(addEntry(v, 'n3', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));
    v = unwrap(updateEntry(v, 'n5', { lastUsedAt: 200 }, ctx()));
    v = unwrap(updateEntry(v, 'n6', { lastUsedAt: 500 }, ctx()));

    const hits = search(v, 'admin');
    // Expected order:
    // 1. n6 (prefix match, lastUsedAt 500)
    // 2. n5 (prefix match, lastUsedAt 200)
    // 3. n4 (prefix match, unused, earlier in tree than n7)
    // 4. n7 (prefix match, unused, later in tree)
    // 5. n2 (non-prefix match, even though lastUsedAt is 999999)
    expect(hits.map((h) => h.entry.id)).toEqual(['n6', 'n5', 'n4', 'n7', 'n2']);
  });
});
