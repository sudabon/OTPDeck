import type { TreeError, TreeErrorCode } from '../../core/types';

export type EditKind =
  | 'move'
  | 'reorder'
  | 'createFolder'
  | 'rename'
  | 'wrap'
  | 'dissolve'
  | 'setEnvTag'
  | 'updateEntry'
  | 'trash'
  | 'restore'
  | 'purge'
  | 'emptyTrash';

export type EditError = TreeError | { code: 'OUTDATED' };

export const DEPTH_EXCEEDED_MESSAGE = '階層の上限(3段)を超えます';
export const CYCLE_MESSAGE = '移動するフォルダ自身とその中には移動できません';
export const NOT_FOUND_MESSAGE = '対象が見つかりません。他のウィンドウで変更された可能性があります';
export const INVALID_MOVE_TARGET_MESSAGE = 'この場所には移動できません';
export const INVALID_OPERATION_MESSAGE = 'この操作は実行できません';
export const NOT_SAME_PARENT_MESSAGE = '同じ場所にある項目だけをまとめられます';
export const OUTDATED_UNDO_MESSAGE = 'ほかの変更が保存されたため元に戻せません';
export const EDIT_SAVE_FAILED_MESSAGE = '保存に失敗しました。もう一度お試しください';
export const UNDO_SUCCESS_MESSAGE = '元に戻しました';
export const DUPLICATE_MOVE_SUFFIX = '（移動先に同じ名前の項目があります）';
export const RESTORE_FALLBACK_MESSAGE = '元の場所に戻せないため、ホームに復元しました';
export const EMPTY_NAME_ERROR = '名前を入力してください';
export const SECRET_CHANGE_CONFIRM_MESSAGE =
  'シークレットを変更すると、これまでのコードは生成できなくなります';
export const PERMANENT_DELETE_WARNING =
  'この操作は元に戻せません。シークレットを失うと、そのアカウントにログインできなくなります';

export const EDIT_TOAST_DURATION_MS = 6000;

export const EDIT_SUCCESS_MESSAGES: Readonly<Record<EditKind, string>> = {
  move: '移動しました',
  reorder: '並べ替えました',
  createFolder: 'フォルダを作成しました',
  rename: '名前を変更しました',
  wrap: 'フォルダにまとめました',
  dissolve: 'フォルダを解除しました',
  setEnvTag: '環境タグを変更しました',
  updateEntry: '詳細を保存しました',
  trash: 'ゴミ箱に移動しました',
  restore: '復元しました',
  purge: '完全に削除しました',
  emptyTrash: 'ゴミ箱を空にしました',
};

export function treeErrorMessage(code: TreeErrorCode | 'OUTDATED', kind?: EditKind): string {
  switch (code) {
    case 'NOT_FOUND':
      return NOT_FOUND_MESSAGE;
    case 'DEPTH_EXCEEDED':
      return DEPTH_EXCEEDED_MESSAGE;
    case 'CYCLE':
      return CYCLE_MESSAGE;
    case 'INVALID_TARGET':
      return kind === 'move' ? INVALID_MOVE_TARGET_MESSAGE : INVALID_OPERATION_MESSAGE;
    case 'NOT_SAME_PARENT':
      return NOT_SAME_PARENT_MESSAGE;
    case 'OUTDATED':
      return OUTDATED_UNDO_MESSAGE;
  }
}

export function editErrorMessage(error: EditError, kind?: EditKind): string {
  if (error.code === 'OUTDATED' && kind === 'rename') {
    return '他のウィンドウで名前が変更されたため、保存を中止しました。新しい名前を確認してください';
  }
  if (error.code === 'OUTDATED' && (kind === 'purge' || kind === 'emptyTrash')) {
    return 'ゴミ箱の内容が変更されたため、削除を中止しました。対象をもう一度確認してください';
  }
  return treeErrorMessage(error.code, kind);
}

export function formatDuplicateSiblingWarning(existingName: string): string {
  return `同じ場所に「${existingName}」が既にあります`;
}

export function formatTrashConfirmMessage(
  targets: ReadonlyArray<{ kind: 'folder' | 'entry'; name: string }>,
  totalEntries: number,
): string {
  if (targets.length === 1) {
    const first = targets[0]!;
    if (first.kind === 'entry') {
      return `『${first.name}』をゴミ箱に移動しますか？`;
    }
    return `『${first.name}』をゴミ箱に移動しますか？ 配下のエントリ ${totalEntries} 件も移動します`;
  }
  return `${targets.length} 項目をゴミ箱に移動しますか？ エントリ ${totalEntries} 件が含まれます`;
}

export function formatRestoreToastMessage(
  name: string,
  restoredToOriginal: boolean,
  originalPath: string,
): string {
  if (restoredToOriginal) {
    return `『${name}』を復元しました（${originalPath}）`;
  }
  return RESTORE_FALLBACK_MESSAGE;
}

export function formatPurgeTargetDescription(name: string): string {
  return `『${name}』を完全に削除します`;
}

export function formatEmptyTrashTargetDescription(count: number): string {
  return `ゴミ箱の ${count} 項目をすべて完全に削除します`;
}
