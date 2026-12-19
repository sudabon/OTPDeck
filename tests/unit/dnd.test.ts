import { describe, expect, test } from 'vitest';
import { addEntry, createEmptyVault, createFolder } from '../../src/core/tree';
import { ROOT_ID, type Result, type TreeError, type Vault } from '../../src/core/types';
import {
  buildInvalidDropTargets,
  buildJapaneseAnnouncements,
  parseDropTarget,
} from '../../src/ui/edit/dnd';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

describe('edit/dnd helpers (6.4, 6.6)', () => {
  test('parseDropTarget が into: / crumb: / sortable を区別する', () => {
    expect(parseDropTarget('into:f1')).toEqual({ kind: 'into', folderId: 'f1' });
    expect(parseDropTarget('crumb:root')).toEqual({ kind: 'crumb', folderId: 'root' });
    expect(parseDropTarget('node-1')).toEqual({ kind: 'sortable', nodeId: 'node-1' });
    expect(parseDropTarget(null)).toBeNull();
  });

  test('buildInvalidDropTargets は 01 の move 試し適用で深さ超過・循環をマップ化する', () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `d${++seq}` });
    let v = createEmptyVault(ctx());
    // 移動対象1: 高さ2のフォルダ d1 (d1 -> d2)
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // d1
    v = unwrap(createFolder(v, 'd1', 'sub', undefined, undefined, ctx())); // d2
    // 候補: d3 (深さ1) -> d4 (深さ2) -> d5 (深さ3)
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // d3
    v = unwrap(createFolder(v, 'd3', 'prod', undefined, 'prod', ctx())); // d4
    v = unwrap(createFolder(v, 'd4', 'role', undefined, undefined, ctx())); // d5
    // 移動対象2: エントリ d6
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        {
          name: 'admin',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // d6

    const candidates = [ROOT_ID, 'd1', 'd2', 'd3', 'd4', 'd5'];

    // 高さ2のフォルダ d1 をドラッグ:
    // - d1, d2 は CYCLE
    // - d4 (depth 2 + height 2 = 4 > 3), d5 (3 + 2 = 5 > 3) は DEPTH_EXCEEDED
    // - ROOT_ID, d3 は有効なのでマップに含まれない
    const invalidForFolder = buildInvalidDropTargets(v, 'd1', candidates);
    expect(invalidForFolder.get('d1')).toBe('移動するフォルダ自身とその中には移動できません');
    expect(invalidForFolder.get('d2')).toBe('移動するフォルダ自身とその中には移動できません');
    expect(invalidForFolder.get('d4')).toBe('階層の上限(3段)を超えます');
    expect(invalidForFolder.get('d5')).toBe('階層の上限(3段)を超えます');
    expect(invalidForFolder.has(ROOT_ID)).toBe(false);
    expect(invalidForFolder.has('d3')).toBe(false);

    // エントリ d6 はどのフォルダへも移動できるため無効マップは空
    const invalidForEntry = buildInvalidDropTargets(v, 'd6', candidates);
    expect(invalidForEntry.size).toBe(0);

    // 日本語読み上げ文
    const announcements = buildJapaneseAnnouncements(v);
    expect(announcements.onDragStart({ active: { id: 'd6' } })).toContain('admin');
    expect(announcements.onDragEnd({ active: { id: 'd6' }, over: { id: 'd3' } })).toContain(
      '移動しました',
    );
    expect(announcements.onDragCancel({ active: { id: 'd6' } })).toContain('取り消しました');
  });
});
