import { describe, expect, test } from 'vitest';
import { getFolderAvailability } from '../../../src/core/folderPicker';
import { createEmptyVault, createFolder } from '../../../src/core/tree';
import { ROOT_ID, type Result, type TreeError, type Vault } from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeCtx() {
  let seq = 0;
  return () => ({ now: 1000 + seq, genId: () => `f${++seq}` });
}

describe('folderAvailability (8.2)', () => {
  test('エントリ配置時はルートと深さ1〜3のすべてが有効になる', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'A', undefined, undefined, ctx())); // f1 (depth 1)
    v = unwrap(createFolder(v, 'f1', 'B', undefined, undefined, ctx())); // f2 (depth 2)
    v = unwrap(createFolder(v, 'f2', 'C', undefined, undefined, ctx())); // f3 (depth 3)

    for (const id of [ROOT_ID, 'f1', 'f2', 'f3']) {
      expect(getFolderAvailability(v, id, { kind: 'entry' })).toEqual({ allowed: true });
    }
  });

  test('ノード移動時は深さ超過（DEPTH_EXCEEDED）と自分自身・子孫（CYCLE）を無効にする', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    // 移動対象: f1 (height 2: f1 -> f2)
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', 'sub', undefined, undefined, ctx())); // f2

    // 移動先候補: f3 (depth 1) -> f4 (depth 2) -> f5 (depth 3)
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // f3
    v = unwrap(createFolder(v, 'f3', 'prod', undefined, 'prod', ctx())); // f4
    v = unwrap(createFolder(v, 'f4', '管理系', undefined, undefined, ctx())); // f5

    const placement = { kind: 'nodes' as const, ids: ['f1'] };
    // ルート(0 + 2 <= 3) と 深さ1(1 + 2 <= 3) は有効
    expect(getFolderAvailability(v, ROOT_ID, placement)).toEqual({ allowed: true });
    expect(getFolderAvailability(v, 'f3', placement)).toEqual({ allowed: true });

    // 深さ2(2 + 2 > 3) と 深さ3(3 + 2 > 3) は DEPTH_EXCEEDED
    expect(getFolderAvailability(v, 'f4', placement)).toEqual({
      allowed: false,
      reasonCode: 'DEPTH_EXCEEDED',
    });
    expect(getFolderAvailability(v, 'f5', placement)).toEqual({
      allowed: false,
      reasonCode: 'DEPTH_EXCEEDED',
    });

    // 自分自身と子孫は CYCLE
    expect(getFolderAvailability(v, 'f1', placement)).toEqual({
      allowed: false,
      reasonCode: 'CYCLE',
    });
    expect(getFolderAvailability(v, 'f2', placement)).toEqual({
      allowed: false,
      reasonCode: 'CYCLE',
    });
  });
});
