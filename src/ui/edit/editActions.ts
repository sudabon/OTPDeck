import type { NodeId, Result, TreeError, Vault } from '../../core/types';
import { logger } from '../../logging/logger';
import { LockedError, type Mutation } from '../../storage/vaultRepo';
import { errorMessage, type BrowseStore, type UndoSnapshot } from '../store';
import {
  DUPLICATE_MOVE_SUFFIX,
  EDIT_SAVE_FAILED_MESSAGE,
  EDIT_SUCCESS_MESSAGES,
  EDIT_TOAST_DURATION_MS,
  OUTDATED_UNDO_MESSAGE,
  UNDO_SUCCESS_MESSAGE,
  editErrorMessage,
  type EditError,
  type EditKind,
} from './messages';
import { sameIgnoringUsage, withLatestUsage } from './undoSnapshot';

export interface EditStoreDeps {
  repo: {
    mutate: <E = TreeError>(op: Mutation<E>) => Promise<Result<Vault, E>>;
  };
  browse: BrowseStore;
  getSnapshot?: () => { status: string };
}

function isUnlocked(store: EditStoreDeps): boolean {
  return !store.getSnapshot || store.getSnapshot().status === 'unlocked';
}

export interface RunEditOptions {
  undoable?: boolean;
  message?: string | ((nextVault: Vault, beforeVault: Vault) => string);
  silentOnError?: boolean;
}

export function normalizeItemName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * 同じ親フォルダ内（ゴミ箱を除く）で同じ名前（前後空白除去・大小無視）の項目を探し、
 * 見つかった最初の項目の名前を返す。
 */
export function findDuplicateSiblingName(
  vault: Vault,
  parentId: NodeId,
  name: string,
  excludeIds?: ReadonlySet<NodeId>,
): string | null {
  const key = normalizeItemName(name);
  if (key.length === 0) return null;
  const parent = vault.nodes[parentId];
  if (!parent || parent.kind !== 'folder') return null;

  for (const childId of parent.children) {
    if (excludeIds?.has(childId)) continue;
    const child = vault.nodes[childId];
    if (!child || child.deletedAt !== undefined) continue;
    if (normalizeItemName(child.name) === key) {
      return child.name;
    }
  }
  return null;
}

/**
 * 移動先の親フォルダに、移動する項目と同じ名前の既存項目があるかを判定する。
 */
export function hasDuplicateInTarget(
  beforeVault: Vault,
  targetFolderId: NodeId,
  movingIds: readonly NodeId[],
): boolean {
  const exclude = new Set(movingIds);
  for (const id of movingIds) {
    const node = beforeVault.nodes[id];
    if (!node || node.deletedAt !== undefined) continue;
    if (findDuplicateSiblingName(beforeVault, targetFolderId, node.name, exclude) !== null) {
      return true;
    }
  }
  return false;
}

export function withDuplicateMoveSuffix(baseMessage: string, hasDuplicate: boolean): string {
  return hasDuplicate ? `${baseMessage}${DUPLICATE_MOVE_SUFFIX}` : baseMessage;
}

export async function runEdit<E extends EditError = TreeError>(
  store: EditStoreDeps,
  kind: EditKind,
  op: (vault: Vault) => Result<Vault, E>,
  options: RunEditOptions = {},
): Promise<Result<Vault, E> | null> {
  const undoable = options.undoable ?? true;
  let beforeVault: Vault | null = null;

  let result: Result<Vault, E>;
  try {
    result = await store.repo.mutate<E>((currentVault) => {
      const next = op(currentVault);
      if (next.ok) {
        beforeVault = currentVault;
      }
      return next;
    });
  } catch (error) {
    if (error instanceof LockedError) {
      return null;
    }
    logger.error(error);
    if (!options.silentOnError && isUnlocked(store)) {
      store.browse.getState().showToast({
        message: errorMessage(error, EDIT_SAVE_FAILED_MESSAGE),
        tone: 'error',
        durationMs: 4000,
      });
    }
    return null;
  }

  if (!isUnlocked(store)) {
    return null;
  }

  const browse = store.browse.getState();

  if (!result.ok) {
    if (!options.silentOnError) {
      browse.showToast({
        message: editErrorMessage(result.error, kind),
        tone: 'error',
        durationMs: 4000,
      });
    }
    return result;
  }

  const resolvedMessage =
    typeof options.message === 'function'
      ? options.message(result.value, beforeVault!)
      : (options.message ?? EDIT_SUCCESS_MESSAGES[kind]);

  if (undoable) {
    browse.setUndo({
      kind,
      before: beforeVault!,
      after: result.value,
    });
    browse.showToast({
      message: resolvedMessage,
      durationMs: EDIT_TOAST_DURATION_MS,
      action: {
        label: '元に戻す',
        onAction: () => runUndo(store),
      },
    });
  } else {
    browse.clearUndo();
    browse.dismissToast();
    if (resolvedMessage.length > 0) {
      browse.showToast({
        message: resolvedMessage,
      });
    }
  }

  return result;
}

const pendingUndos = new WeakSet<UndoSnapshot>();

export async function runUndo(
  store: EditStoreDeps,
): Promise<
  { ok: true; value: Vault } | { ok: false; code: 'EMPTY' | 'OUTDATED' | 'LOCKED' | 'FAILED' }
> {
  const browse = store.browse.getState();
  const undo = browse.edit.undo;
  if (!undo || pendingUndos.has(undo)) {
    return { ok: false, code: 'EMPTY' };
  }

  let result: Result<Vault, { code: 'OUTDATED' }>;
  pendingUndos.add(undo);
  try {
    result = await store.repo.mutate<{ code: 'OUTDATED' }>((currentVault) => {
      if (!sameIgnoringUsage(currentVault, undo.after)) {
        return { ok: false, error: { code: 'OUTDATED' } };
      }
      return { ok: true, value: withLatestUsage(undo.before, currentVault) };
    });
  } catch (error) {
    if (error instanceof LockedError) {
      return { ok: false, code: 'LOCKED' };
    }
    logger.error(error);
    if (isUnlocked(store) && store.browse.getState().edit.undo === undo) {
      store.browse.getState().showToast({
        message: errorMessage(error, EDIT_SAVE_FAILED_MESSAGE),
        tone: 'error',
        durationMs: 4000,
      });
    }
    return { ok: false, code: 'FAILED' };
  } finally {
    pendingUndos.delete(undo);
  }

  if (!isUnlocked(store)) {
    return { ok: false, code: 'LOCKED' };
  }

  // 保存を待つ間に別の編集が完了していたら、その undo と通知を残す。
  if (store.browse.getState().edit.undo !== undo) {
    return result.ok ? result : { ok: false, code: 'OUTDATED' };
  }
  store.browse.getState().clearUndo();

  if (!result.ok) {
    store.browse.getState().showToast({
      message: OUTDATED_UNDO_MESSAGE,
      tone: 'error',
      durationMs: 4000,
    });
    return { ok: false, code: 'OUTDATED' };
  }

  store.browse.getState().showToast({
    message: UNDO_SUCCESS_MESSAGE,
  });
  return { ok: true, value: result.value };
}

export { sameIgnoringUsage, withLatestUsage };
