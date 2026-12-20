import { describe, expect, test } from 'vitest';
import {
  collectActiveSecrets,
  findDuplicateEntry,
  normalizeSecretForComparison,
} from '../../../src/core/duplicates';
import { addEntry, createEmptyVault, createFolder, trash } from '../../../src/core/tree';
import {
  ROOT_ID,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeCtx() {
  let seq = 0;
  return () => ({ now: 1000 + seq, genId: () => `n${++seq}` });
}

const makeOtp = (secret: string): OtpParams => ({
  secret,
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
});

describe('duplicates', () => {
  test('ルートから到達可能な同一シークレットを検索し「サービスA / prod / admin」形式のパスを返す', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // n1
    v = unwrap(createFolder(v, 'n1', 'prod', undefined, 'prod', ctx())); // n2
    v = unwrap(
      addEntry(v, 'n2', { name: 'admin', otp: makeOtp('JBSWY3DPEHPK3PXP') }, undefined, ctx()),
    ); // n3

    expect(findDuplicateEntry(v, 'JBSWY3DPEHPK3PXP')).toEqual({
      entryId: 'n3',
      parentId: 'n2',
      path: ['サービスA', 'prod'],
      entryName: 'admin',
      displayPath: 'サービスA / prod / admin',
    });
  });

  test('正規化前の表記違い（小文字・空白・ハイフン・=）でも一致する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        { name: 'root-entry', otp: makeOtp('jbsw y3dp-ehpk 3pxp==') },
        undefined,
        ctx(),
      ),
    );

    expect(normalizeSecretForComparison('jbsw y3dp-ehpk 3pxp==')).toBe('JBSWY3DPEHPK3PXP');
    const match = findDuplicateEntry(v, 'JBSWY3DPEHPK3PXP');
    expect(match?.entryName).toBe('root-entry');
    expect(match?.displayPath).toBe('root-entry');
    expect(match?.parentId).toBe(ROOT_ID);
  });

  test('ゴミ箱に入れたフォルダの配下のエントリと、直接ゴミ箱に入れたエントリは対象外になる', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // n1
    v = unwrap(createFolder(v, 'n1', 'prod', undefined, 'prod', ctx())); // n2
    v = unwrap(
      addEntry(v, 'n2', { name: 'nested', otp: makeOtp('JBSWY3DPEHPK3PXP') }, undefined, ctx()),
    ); // n3
    v = unwrap(
      addEntry(v, ROOT_ID, { name: 'direct', otp: makeOtp('GEZDGNBVGY3TQOJQ') }, undefined, ctx()),
    ); // n4

    // 親フォルダ n1 をゴミ箱へ（n3 自身には deletedAt が付かない）
    v = unwrap(trash(v, ['n1'], ctx()));
    // n4 を直接ゴミ箱へ
    v = unwrap(trash(v, ['n4'], ctx()));

    expect(findDuplicateEntry(v, 'JBSWY3DPEHPK3PXP')).toBeNull();
    expect(findDuplicateEntry(v, 'GEZDGNBVGY3TQOJQ')).toBeNull();
    expect(collectActiveSecrets(v).size).toBe(0);
  });

  test('複数一致する場合は表示順で最初のエントリを返す', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'A', undefined, undefined, ctx())); // n1
    v = unwrap(
      addEntry(v, 'n1', { name: 'first', otp: makeOtp('JBSWY3DPEHPK3PXP') }, undefined, ctx()),
    ); // n2
    v = unwrap(
      addEntry(v, ROOT_ID, { name: 'second', otp: makeOtp('JBSWY3DPEHPK3PXP') }, undefined, ctx()),
    ); // n3

    expect(findDuplicateEntry(v, 'JBSWY3DPEHPK3PXP')?.entryId).toBe('n2');
  });

  test('一致しない場合・空文字は null を返す', () => {
    const v = createEmptyVault({ now: 1000 });
    expect(findDuplicateEntry(v, 'JBSWY3DPEHPK3PXP')).toBeNull();
    expect(findDuplicateEntry(v, '   ')).toBeNull();
  });
});
