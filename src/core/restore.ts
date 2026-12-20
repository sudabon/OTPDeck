import { assertInvariants, subtreeFolderHeight } from './tree';
import { MAX_FOLDER_DEPTH, ROOT_ID, type FolderNode, type Vault, type Result } from './types';

type CopyOptions = { newId: () => string; now: number };

export function needsRootRestore(backup: Vault): boolean {
  return subtreeFolderHeight(backup, ROOT_ID) > MAX_FOLDER_DEPTH;
}

export function mergeBackupAsFolder(
  current: Vault,
  backup: Vault,
  options: CopyOptions & { folderName: string },
): Result<Vault, 'DEPTH_EXCEEDED'> {
  if (needsRootRestore(backup)) return { ok: false, error: 'DEPTH_EXCEEDED' };
  return { ok: true, value: copyBackup(current, backup, options, options.folderName) };
}

export function mergeBackupAtRoot(current: Vault, backup: Vault, options: CopyOptions): Vault {
  return copyBackup(current, backup, options);
}

function copyBackup(
  current: Vault,
  backup: Vault,
  { newId, now }: CopyOptions,
  folderName?: string,
): Vault {
  const root = current.nodes[ROOT_ID] as FolderNode;
  const folderId = folderName === undefined ? ROOT_ID : newId();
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
  const children = (backup.nodes[ROOT_ID] as FolderNode).children.map((id) => copy(id, folderId));
  if (folderName !== undefined) {
    nodes[folderId] = {
      kind: 'folder',
      id: folderId,
      name: folderName,
      parentId: ROOT_ID,
      createdAt: now,
      updatedAt: now,
      children,
    };
  }
  const added = folderName === undefined ? children : [folderId];
  nodes[ROOT_ID] = { ...root, children: [...root.children, ...added] };
  const value = { ...current, nodes };
  assertInvariants(value);
  return value;
}
