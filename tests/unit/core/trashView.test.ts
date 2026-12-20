import { describe, expect, test } from 'vitest';
import {
  MISSING_ORIGINAL_PATH,
  countTrashedFolderEntries,
  formatActiveFolderPath,
  getTrashItems,
  getTrashOriginalPath,
  listTrashRoots,
} from '../../../src/core/trashView';
import { addEntry, createEmptyVault, createFolder, purge, trash } from '../../../src/core/tree';
import { ROOT_ID, type Result, type TreeError, type Vault } from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

describe('trashView (2.5)', () => {
  test('ゴミ箱一覧は deletedAt 新しい順で、配下の項目を重複させず、配下エントリ数と元の場所を返す', () => {
    let seq = 0;
    const ctx = (now = 1000 + seq) => ({ now, genId: () => `t${++seq}` });
    let v = createEmptyVault(ctx(1000));
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx(1001))); // t1
    v = unwrap(createFolder(v, 't1', 'prod', undefined, 'prod', ctx(1002))); // t2
    v = unwrap(
      addEntry(
        v,
        't2',
        {
          name: 'admin',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(1003),
      ),
    ); // t3
    v = unwrap(createFolder(v, ROOT_ID, 'サービスC', undefined, undefined, ctx(1004))); // t4
    v = unwrap(createFolder(v, 't4', 'sub', undefined, undefined, ctx(1005))); // t5
    v = unwrap(
      addEntry(
        v,
        't4',
        {
          name: 'e1',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(1006),
      ),
    ); // t6
    v = unwrap(
      addEntry(
        v,
        't5',
        {
          name: 'e2',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(1007),
      ),
    ); // t7

    // 先に admin (t3) をゴミ箱へ、次に サービスC (t4) をゴミ箱へ
    v = unwrap(trash(v, ['t3'], { now: 2000 }));
    v = unwrap(trash(v, ['t4'], { now: 3000 }));

    // フォルダ配下の t5/t6/t7 は deletedAt を持たないためルート一覧に出ない
    const roots = listTrashRoots(v);
    expect(roots.map((n) => n.id)).toEqual(['t4', 't3']);

    expect(countTrashedFolderEntries(v, 't4')).toBe(2);
    expect(countTrashedFolderEntries(v, 't3')).toBe(0);
    expect(countTrashedFolderEntries(v, 'missing')).toBe(0);

    expect(formatActiveFolderPath(v, ROOT_ID)).toBe('ホーム');
    expect(formatActiveFolderPath(v, 't2')).toBe('ホーム / サービスA / prod');
    expect(formatActiveFolderPath(v, 't4')).toBeNull();

    const items = getTrashItems(v);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      originalPath: 'ホーム',
      entryCount: 2,
    });
    expect(items[0]!.node.id).toBe('t4');
    expect(items[1]).toMatchObject({
      originalPath: 'ホーム / サービスA / prod',
      entryCount: 1,
    });
    expect(items[1]!.node.id).toBe('t3');

    // 先に子 t3 を捨ててから親フォルダ t2 を捨てても、t3 は消えずに両方一覧に残る
    v = unwrap(trash(v, ['t2'], { now: 4000 }));
    expect(listTrashRoots(v).map((n) => n.id)).toEqual(['t2', 't4', 't3']);
    expect(getTrashItems(v).map((item) => item.node.id)).toEqual(['t2', 't4', 't3']);
    expect(getTrashOriginalPath(v, v.nodes['t3']!)).toBe(MISSING_ORIGINAL_PATH);
    v = unwrap(purge(v, ['t2']));
    expect(getTrashOriginalPath(v, v.nodes['t3']!)).toBe(MISSING_ORIGINAL_PATH);

    // deletedFrom が未定義のノードでも安全に返す
    expect(getTrashOriginalPath(v, { ...v.nodes['t3']!, deletedFrom: undefined })).toBe(
      MISSING_ORIGINAL_PATH,
    );
  });
});
