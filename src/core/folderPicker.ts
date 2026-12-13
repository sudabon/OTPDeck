import { listChildFolders, normalizeFolderNameForMatch } from './importDefaults';
import { folderDepth, isOnTree, move } from './tree';
import { MAX_FOLDER_DEPTH, ROOT_ID, type NodeId, type Vault } from './types';

export interface FolderTreeItem {
  id: NodeId;
  name: string;
  depth: number;
  parentId: NodeId | null;
  children: FolderTreeItem[];
}

export type Placement = { kind: 'entry' } | { kind: 'nodes'; ids: NodeId[] };

export type FolderDisabledReasonCode = 'DEPTH_EXCEEDED' | 'CYCLE';

export type FolderAvailability =
  { allowed: true } | { allowed: false; reasonCode: FolderDisabledReasonCode };

export function buildFolderTree(vault: Vault): FolderTreeItem {
  const visited = new Set<NodeId>();

  const build = (folderId: NodeId, depth: number): FolderTreeItem => {
    visited.add(folderId);
    const node = vault.nodes[folderId];
    const name = folderId === ROOT_ID ? 'ルート' : (node?.name ?? '');
    const parentId = folderId === ROOT_ID ? null : (node?.parentId ?? null);
    const children: FolderTreeItem[] = [];

    if (node && node.kind === 'folder' && node.deletedAt === undefined) {
      for (const childId of node.children) {
        if (visited.has(childId)) continue;
        const child = vault.nodes[childId];
        if (!child || child.kind !== 'folder' || child.deletedAt !== undefined) continue;
        children.push(build(child.id, depth + 1));
      }
    }

    return { id: folderId, name, depth, parentId, children };
  };

  return build(ROOT_ID, 0);
}

export function getAncestorFolderIds(vault: Vault, folderId: NodeId): NodeId[] {
  if (!isOnTree(vault, folderId)) return [ROOT_ID];
  const ancestors: NodeId[] = [];
  const seen = new Set<NodeId>();
  let cur = vault.nodes[folderId];
  while (cur && cur.parentId !== null) {
    const pid = cur.parentId;
    if (seen.has(pid)) break;
    seen.add(pid);
    ancestors.push(pid);
    if (pid === ROOT_ID) break;
    cur = vault.nodes[pid];
  }
  ancestors.reverse();
  if (ancestors.length === 0) return [ROOT_ID];
  return ancestors;
}

export function getFolderAvailability(
  vault: Vault,
  targetFolderId: NodeId,
  placement: Placement,
): FolderAvailability {
  if (placement.kind === 'entry') {
    return { allowed: true };
  }

  const trial = move(vault, placement.ids, targetFolderId);
  if (trial.ok) {
    return { allowed: true };
  }

  if (trial.error.code === 'DEPTH_EXCEEDED') {
    return { allowed: false, reasonCode: 'DEPTH_EXCEEDED' };
  }
  if (trial.error.code === 'CYCLE') {
    return { allowed: false, reasonCode: 'CYCLE' };
  }
  return { allowed: true };
}

export function canCreateChildFolder(vault: Vault, parentId: NodeId): boolean {
  if (!isOnTree(vault, parentId)) return false;
  const node = vault.nodes[parentId];
  if (!node || node.kind !== 'folder') return false;
  return folderDepth(vault, parentId) < MAX_FOLDER_DEPTH;
}

export function hasDuplicateSiblingFolder(vault: Vault, parentId: NodeId, name: string): boolean {
  const key = normalizeFolderNameForMatch(name);
  if (key.length === 0) return false;
  return listChildFolders(vault, parentId).some(
    (folder) => normalizeFolderNameForMatch(folder.name) === key,
  );
}
