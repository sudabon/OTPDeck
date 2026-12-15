import {
  closestCenter,
  pointerWithin,
  type CollisionDetection,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { move } from '../../core/tree';
import type { NodeId, Vault } from '../../core/types';
import { CYCLE_MESSAGE, DEPTH_EXCEEDED_MESSAGE } from './messages';

export const INTO_PREFIX = 'into:';
export const CRUMB_PREFIX = 'crumb:';
export const AUTO_EXPAND_DELAY_MS = 800;

export type ParsedDropTarget =
  | { kind: 'into'; folderId: NodeId }
  | { kind: 'crumb'; folderId: NodeId }
  | { kind: 'sortable'; nodeId: NodeId };

export function parseDropTarget(id: UniqueIdentifier | null | undefined): ParsedDropTarget | null {
  if (id === null || id === undefined) return null;
  const raw = String(id);
  if (raw.startsWith(INTO_PREFIX)) {
    return { kind: 'into', folderId: raw.slice(INTO_PREFIX.length) };
  }
  if (raw.startsWith(CRUMB_PREFIX)) {
    return { kind: 'crumb', folderId: raw.slice(CRUMB_PREFIX.length) };
  }
  return { kind: 'sortable', nodeId: raw };
}

/**
 * ドラッグ中の項目について、候補となるフォルダ行・パンくずの各要素に move を試し適用し、
 * 移動できない要素の「ID -> 理由」マップを返す（06-add-hierarchy-editing D4）。
 */
export function buildInvalidDropTargets(
  vault: Vault,
  activeId: NodeId,
  candidateFolderIds: readonly NodeId[],
): Map<NodeId, string> {
  const invalid = new Map<NodeId, string>();
  const seen = new Set<NodeId>();

  for (const targetId of candidateFolderIds) {
    if (seen.has(targetId)) continue;
    seen.add(targetId);

    const trial = move(vault, [activeId], targetId);
    if (!trial.ok) {
      if (trial.error.code === 'DEPTH_EXCEEDED') {
        invalid.set(targetId, DEPTH_EXCEEDED_MESSAGE);
      } else if (trial.error.code === 'CYCLE') {
        invalid.set(targetId, CYCLE_MESSAGE);
      }
    }
  }

  return invalid;
}

/**
 * pointerWithin で into: / crumb: に当たればそれを優先し、当たらなければ closestCenter で
 * 並べ替え位置を選ぶ独自衝突判定（06-add-hierarchy-editing D3）。
 * キーボードドラッグ中は同一一覧内の並べ替えのみを対象にする。
 */
export function createBrowseCollisionDetection(isKeyboardDrag: () => boolean): CollisionDetection {
  return (args) => {
    const activeRaw = String(args.active.id);

    if (isKeyboardDrag()) {
      const sortableOnly = args.droppableContainers.filter((container) => {
        const id = String(container.id);
        return !id.startsWith(INTO_PREFIX) && !id.startsWith(CRUMB_PREFIX);
      });
      return closestCenter({ ...args, droppableContainers: sortableOnly });
    }

    const within = pointerWithin(args);
    const special = within.filter((collision) => {
      const id = String(collision.id);
      if (id === `${INTO_PREFIX}${activeRaw}`) return false;
      return id.startsWith(INTO_PREFIX) || id.startsWith(CRUMB_PREFIX);
    });
    if (special.length > 0) {
      return special;
    }

    const sortableOnly = args.droppableContainers.filter((container) => {
      const id = String(container.id);
      return !id.startsWith(INTO_PREFIX) && !id.startsWith(CRUMB_PREFIX);
    });
    return closestCenter({ ...args, droppableContainers: sortableOnly });
  };
}

export function buildJapaneseAnnouncements(vault: Vault | null) {
  const labelOf = (id: UniqueIdentifier | undefined): string => {
    if (id === undefined || !vault) return '項目';
    const parsed = parseDropTarget(id);
    if (!parsed) return '項目';
    const targetId = parsed.kind === 'sortable' ? parsed.nodeId : parsed.folderId;
    return vault.nodes[targetId]?.name || 'ホーム';
  };

  return {
    onDragStart({ active }: { active: { id: UniqueIdentifier } }) {
      return `「${labelOf(active.id)}」を持ち上げました。上下キーで移動先を選び、Space または Enter で確定、Esc で取り消します。`;
    },
    onDragOver({
      active,
      over,
    }: {
      active: { id: UniqueIdentifier };
      over: { id: UniqueIdentifier } | null;
    }) {
      if (!over || active.id === over.id) return undefined;
      return `「${labelOf(active.id)}」を「${labelOf(over.id)}」の位置へ移動中です。`;
    },
    onDragEnd({
      active,
      over,
    }: {
      active: { id: UniqueIdentifier };
      over: { id: UniqueIdentifier } | null;
    }) {
      if (!over || active.id === over.id) {
        return `「${labelOf(active.id)}」を元の位置に戻しました。`;
      }
      return `「${labelOf(active.id)}」を「${labelOf(over.id)}」の位置へ移動しました。`;
    },
    onDragCancel({ active }: { active: { id: UniqueIdentifier } }) {
      return `「${labelOf(active.id)}」の移動を取り消しました。`;
    },
  };
}
