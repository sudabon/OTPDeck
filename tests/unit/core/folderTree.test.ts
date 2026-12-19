import { describe, expect, test } from 'vitest';
import {
  buildFolderTree,
  canCreateChildFolder,
  getAncestorFolderIds,
  hasDuplicateSiblingFolder,
} from '../../../src/core/folderPicker';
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
  return () => ({ now: 1000 + seq, genId: () => `f${++seq}` });
}

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

describe('folderTree (8.1)', () => {
  test('ルート配下のフォルダだけを表示順で返し、エントリとゴミ箱のフォルダを除く', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(addEntry(v, ROOT_ID, { name: 'root-entry', otp: SAMPLE_OTP }, undefined, ctx())); // f2
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // f3
    v = unwrap(createFolder(v, ROOT_ID, '削除フォルダ', undefined, undefined, ctx())); // f4
    v = unwrap(createFolder(v, 'f1', 'prod', undefined, 'prod', ctx())); // f5
    v = unwrap(addEntry(v, 'f5', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx())); // f6
    v = unwrap(createFolder(v, 'f5', '管理系', undefined, undefined, ctx())); // f7
    v = unwrap(trash(v, ['f4'], ctx()));

    const tree = buildFolderTree(v);
    expect(tree.id).toBe(ROOT_ID);
    expect(tree.name).toBe('ルート');
    expect(tree.depth).toBe(0);
    expect(tree.children.map((c) => c.name)).toEqual(['サービスA', 'サービスB']);
    expect(tree.children[0]?.children.map((c) => c.name)).toEqual(['prod']);
    expect(tree.children[0]?.children[0]?.children.map((c) => c.name)).toEqual(['管理系']);

    expect(getAncestorFolderIds(v, 'f5')).toEqual([ROOT_ID, 'f1']);
    expect(getAncestorFolderIds(v, 'f7')).toEqual([ROOT_ID, 'f1', 'f5']);
    expect(getAncestorFolderIds(v, ROOT_ID)).toEqual([ROOT_ID]);

    expect(canCreateChildFolder(v, ROOT_ID)).toBe(true);
    expect(canCreateChildFolder(v, 'f5')).toBe(true);
    expect(canCreateChildFolder(v, 'f7')).toBe(false);

    expect(hasDuplicateSiblingFolder(v, 'f1', 'PROD')).toBe(true);
    expect(hasDuplicateSiblingFolder(v, 'f1', 'stg')).toBe(false);
  });
});
