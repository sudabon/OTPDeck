import { ROOT_ID, type EntryNode, type Vault } from './types';

export interface SearchHit {
  entry: EntryNode;
  path: string[];
}

interface RankedHit {
  entry: EntryNode;
  path: string[];
  prefixMatch: boolean;
  order: number;
}

export function normalizeSearchQuery(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .join(' ');
}

export function search(v: Vault, query: string): SearchHit[] {
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) return [];

  const root = v.nodes[ROOT_ID];
  if (!root || root.kind !== 'folder') return [];

  const ranked: RankedHit[] = [];
  let order = 0;

  const visit = (folderId: string, path: string[]) => {
    const folder = v.nodes[folderId];
    if (!folder || folder.kind !== 'folder' || folder.deletedAt !== undefined) return;

    for (const childId of folder.children) {
      const child = v.nodes[childId];
      if (!child || child.deletedAt !== undefined) continue;

      if (child.kind === 'folder') {
        visit(child.id, [...path, child.name]);
        continue;
      }

      const currentOrder = order++;
      const fields: string[] = [...path, child.name];
      if (child.account !== undefined) fields.push(child.account);
      if (child.issuer !== undefined) fields.push(child.issuer);
      const haystack = fields.join(' ').toLowerCase();

      if (tokens.every((token) => haystack.includes(token))) {
        const nameLower = child.name.toLowerCase();
        const prefixMatch = tokens.some((token) => nameLower.startsWith(token));
        ranked.push({
          entry: child,
          path,
          prefixMatch,
          order: currentOrder,
        });
      }
    }
  };

  visit(ROOT_ID, []);

  ranked.sort((a, b) => {
    if (a.prefixMatch !== b.prefixMatch) {
      return a.prefixMatch ? -1 : 1;
    }

    const aUsed = a.entry.lastUsedAt;
    const bUsed = b.entry.lastUsedAt;
    if (aUsed !== undefined && bUsed !== undefined) {
      if (aUsed !== bUsed) return bUsed - aUsed;
    } else if (aUsed !== undefined) {
      return -1;
    } else if (bUsed !== undefined) {
      return 1;
    }

    return a.order - b.order;
  });

  return ranked.map(({ entry, path }) => ({ entry, path }));
}
