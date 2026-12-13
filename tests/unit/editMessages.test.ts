import { describe, expect, test } from 'vitest';
import type { TreeErrorCode } from '../../src/core/types';
import {
  formatDuplicateSiblingWarning,
  formatEmptyTrashTargetDescription,
  formatPurgeTargetDescription,
  formatRestoreToastMessage,
  formatTrashConfirmMessage,
  treeErrorMessage,
  type EditKind,
} from '../../src/ui/edit/messages';

describe('edit/messages (2.1)', () => {
  const nonMoveKinds: EditKind[] = [
    'reorder',
    'createFolder',
    'rename',
    'wrap',
    'dissolve',
    'setEnvTag',
    'updateEntry',
    'trash',
    'restore',
    'purge',
    'emptyTrash',
  ];

  const table: Array<{
    code: TreeErrorCode | 'OUTDATED';
    moveExpected: string;
    otherExpected: string;
  }> = [
    {
      code: 'NOT_FOUND',
      moveExpected: '対象が見つかりません。他のウィンドウで変更された可能性があります',
      otherExpected: '対象が見つかりません。他のウィンドウで変更された可能性があります',
    },
    {
      code: 'DEPTH_EXCEEDED',
      moveExpected: '階層の上限(3段)を超えます',
      otherExpected: '階層の上限(3段)を超えます',
    },
    {
      code: 'CYCLE',
      moveExpected: '移動するフォルダ自身とその中には移動できません',
      otherExpected: '移動するフォルダ自身とその中には移動できません',
    },
    {
      code: 'INVALID_TARGET',
      moveExpected: 'この場所には移動できません',
      otherExpected: 'この操作は実行できません',
    },
    {
      code: 'NOT_SAME_PARENT',
      moveExpected: '同じ場所にある項目だけをまとめられます',
      otherExpected: '同じ場所にある項目だけをまとめられます',
    },
    {
      code: 'OUTDATED',
      moveExpected: 'ほかの変更が保存されたため元に戻せません',
      otherExpected: 'ほかの変更が保存されたため元に戻せません',
    },
  ];

  test('全エラー種別 × 移動 / 移動以外の文言が spec と一致する', () => {
    for (const row of table) {
      expect(treeErrorMessage(row.code, 'move')).toBe(row.moveExpected);
      expect(treeErrorMessage(row.code)).toBe(row.otherExpected);
      for (const kind of nonMoveKinds) {
        expect(treeErrorMessage(row.code, kind)).toBe(row.otherExpected);
      }
    }
  });

  test('補助文言フォーマッタが spec と一致する', () => {
    expect(formatDuplicateSiblingWarning('prod')).toBe('同じ場所に「prod」が既にあります');
    expect(formatTrashConfirmMessage([{ kind: 'entry', name: 'admin' }], 1)).toBe(
      '『admin』をゴミ箱に移動しますか？',
    );
    expect(formatTrashConfirmMessage([{ kind: 'folder', name: 'サービスA' }], 12)).toBe(
      '『サービスA』をゴミ箱に移動しますか？ 配下のエントリ 12 件も移動します',
    );
    expect(
      formatTrashConfirmMessage(
        [
          { kind: 'entry', name: 'admin' },
          { kind: 'folder', name: 'A' },
          { kind: 'folder', name: 'B' },
        ],
        8,
      ),
    ).toBe('3 項目をゴミ箱に移動しますか？ エントリ 8 件が含まれます');
    expect(formatRestoreToastMessage('admin', true, 'ホーム / サービスA / prod')).toBe(
      '『admin』を復元しました（ホーム / サービスA / prod）',
    );
    expect(formatRestoreToastMessage('admin', false, '（元の場所はありません）')).toBe(
      '元の場所に戻せないため、ホームに復元しました',
    );
    expect(formatPurgeTargetDescription('admin')).toBe('『admin』を完全に削除します');
    expect(formatEmptyTrashTargetDescription(3)).toBe(
      'ゴミ箱の 3 項目をすべて完全に削除します',
    );
  });
});
