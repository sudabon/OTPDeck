import { assertInvariants, subtreeFolderHeight } from './tree';
import { MAX_FOLDER_DEPTH, ROOT_ID, type FolderNode, type Vault, type Result } from './types';
export function mergeBackupAsFolder(
  current: Vault,
  backup: Vault,
  { folderName, newId, now }: { folderName: string; newId: () => string; now: number },
): Result<Vault, 'DEPTH_EXCEEDED'> {
  if (subtreeFolderHeight(backup, ROOT_ID) > MAX_FOLDER_DEPTH)
    return { ok: false, error: 'DEPTH_EXCEEDED' };
  const root = current.nodes[ROOT_ID] as FolderNode;
  const folderId = newId();
  const nodes = { ...current.nodes };
  function copy(source: string, parentId: string): string {
    const node = backup.nodes[source]!;
    const id = newId();
    const base = { id, parentId, updatedAt: now };
    nodes[id] =
      node.kind === 'folder'
        ? { ...node, ...base, children: node.children.map((child) => copy(child, id)) }
        : { ...node, ...base, otp: { ...node.otp } };
    return id;
  }
  nodes[folderId] = {
    kind: 'folder',
    id: folderId,
    name: folderName,
    parentId: ROOT_ID,
    createdAt: now,
    updatedAt: now,
    children: (backup.nodes[ROOT_ID] as FolderNode).children.map((child) => copy(child, folderId)),
  };
  nodes[ROOT_ID] = { ...root, children: [...root.children, folderId] };
  const value = { ...current, nodes };
  assertInvariants(value);
  return { ok: true, value };
}
