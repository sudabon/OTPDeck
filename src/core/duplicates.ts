import { prenormalizeBase32Input } from './manualInput';
import { ROOT_ID, type EntryNode, type NodeId, type Vault } from './types';

export interface DuplicateMatch {
  entryId: NodeId;
  parentId: NodeId;
  path: string[];
  entryName: string;
  displayPath: string;
}

export function normalizeSecretForComparison(secret: string): string {
  return prenormalizeBase32Input(secret);
}

function walkReachableEntries(
  vault: Vault,
  visitor: (entry: EntryNode, parentId: NodeId, path: readonly string[]) => boolean | void,
): void {
  const visited = new Set<NodeId>();

  const visit = (folderId: NodeId, path: readonly string[]): boolean => {
    if (visited.has(folderId)) return false;
    visited.add(folderId);
    const folder = vault.nodes[folderId];
    if (!folder || folder.kind !== 'folder' || folder.deletedAt !== undefined) {
      return false;
    }

    for (const childId of folder.children) {
      const child = vault.nodes[childId];
      if (!child || child.deletedAt !== undefined) continue;
      if (child.kind === 'folder') {
        if (visit(child.id, [...path, child.name])) {
          return true;
        }
      } else {
        if (visitor(child, folderId, path) === true) {
          return true;
        }
      }
    }
    return false;
  };

  visit(ROOT_ID, []);
}

export function collectActiveSecrets(vault: Vault): Set<string> {
  const secrets = new Set<string>();
  walkReachableEntries(vault, (entry) => {
    const normalized = normalizeSecretForComparison(entry.otp.secret);
    if (normalized.length > 0) {
      secrets.add(normalized);
    }
  });
  return secrets;
}

export function findDuplicateEntry(vault: Vault, secret: string): DuplicateMatch | null {
  const target = normalizeSecretForComparison(secret);
  if (target.length === 0) return null;

  let match: DuplicateMatch | null = null;
  walkReachableEntries(vault, (entry, parentId, path) => {
    if (normalizeSecretForComparison(entry.otp.secret) === target) {
      const copiedPath = [...path];
      match = {
        entryId: entry.id,
        parentId,
        path: copiedPath,
        entryName: entry.name,
        displayPath: [...copiedPath, entry.name].join(' / '),
      };
      return true;
    }
    return false;
  });

  return match;
}
