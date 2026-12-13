import { getPath, isOnTree } from './tree';
import { ROOT_ID, type NodeId, type TreeNode, type Vault } from './types';

export const MISSING_ORIGINAL_PATH = '（元の場所はありません）';
export const HOME_LABEL = 'ホーム';

export interface TrashItem {
  node: TreeNode;
  originalPath: string;
  entryCount: number;
}

/**
 * ゴミ箱へ移した操作の対象になった項目（deletedAt を持ち、親が deletedAt を持たないノード）を
 * deletedAt の新しい順で返す。
 */
export function listTrashRoots(vault: Vault): TreeNode[] {
  return Object.values(vault.nodes)
    .filter((node) => {
      if (node.deletedAt === undefined) return false;
      if (node.parentId === null) return true;
      const parent = vault.nodes[node.parentId];
      return !parent || parent.deletedAt === undefined;
    })
    .sort((a, b) => b.deletedAt! - a.deletedAt! || a.id.localeCompare(b.id));
}

/**
 * ゴミ箱内のフォルダの配下（または任意のノード配下）にあるエントリ総数を数える。
 * ゴミ箱内のフォルダは isOnTree が false になるため、children を直接走査する。
 */
export function countTrashedFolderEntries(vault: Vault, folderId: NodeId): number {
  const root = vault.nodes[folderId];
  if (!root || root.kind !== 'folder') return 0;

  let total = 0;
  const visited = new Set<NodeId>([folderId]);
  const stack: NodeId[] = [...root.children];

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = vault.nodes[id];
    if (!node) continue;
    if (node.kind === 'entry') {
      total += 1;
    } else {
      for (const childId of node.children) {
        stack.push(childId);
      }
    }
  }

  return total;
}

/**
 * ツリー上に存在するフォルダの「ホーム / サービスA / prod」形式のパスを返す。
 */
export function formatActiveFolderPath(vault: Vault, folderId: NodeId): string | null {
  if (!isOnTree(vault, folderId)) return null;
  const folder = vault.nodes[folderId];
  if (!folder || folder.kind !== 'folder') return null;
  if (folderId === ROOT_ID) return HOME_LABEL;
  const ancestors = getPath(vault, folderId);
  return [HOME_LABEL, ...ancestors, folder.name].join(' / ');
}

/**
 * ゴミ箱内のノードについて、元の場所のパスを返す。
 * 元の親フォルダが存在しないかゴミ箱にある場合は「（元の場所はありません）」を返す。
 */
export function getTrashOriginalPath(vault: Vault, node: TreeNode): string {
  if (node.deletedFrom === undefined) return MISSING_ORIGINAL_PATH;
  return formatActiveFolderPath(vault, node.deletedFrom) ?? MISSING_ORIGINAL_PATH;
}

/**
 * ゴミ箱画面の表示用一覧を返す。
 */
export function getTrashItems(vault: Vault): TrashItem[] {
  return listTrashRoots(vault).map((node) => ({
    node,
    originalPath: getTrashOriginalPath(vault, node),
    entryCount: node.kind === 'folder' ? countTrashedFolderEntries(vault, node.id) : 1,
  }));
}
