import { suggestEnvTag } from './envTag';
import { isOnTree } from './tree';
import { ROOT_ID, type FolderNode, type NodeId, type TreeNode, type Vault } from './types';

export type FolderChoice =
  { kind: 'existing'; id: NodeId; name: string } | { kind: 'new'; name: string } | { kind: 'none' };

export interface ImportDefaultsInput {
  openedAt: NodeId;
  issuer?: string;
  account?: string;
  source?: { origin: string; host: string };
}

export interface ImportDefaults {
  service: FolderChoice;
  env: FolderChoice;
  deepFolderId: NodeId | null;
  deepFolderPath: string[] | null;
  roleName: string;
}

export function normalizeFolderNameForMatch(name: string): string {
  return name.replace(/\s+/g, '').toLowerCase();
}

export function listChildFolders(vault: Vault, parentId: NodeId): FolderNode[] {
  if (!isOnTree(vault, parentId)) return [];
  const parent = vault.nodes[parentId];
  if (!parent || parent.kind !== 'folder') return [];
  const folders: FolderNode[] = [];
  for (const childId of parent.children) {
    const child = vault.nodes[childId];
    if (child && child.kind === 'folder' && child.deletedAt === undefined) {
      folders.push(child);
    }
  }
  return folders;
}

export function listRootFolders(vault: Vault): FolderNode[] {
  return listChildFolders(vault, ROOT_ID);
}

export function findMatchingFolder(
  folders: readonly FolderNode[],
  name: string,
): FolderNode | undefined {
  const key = normalizeFolderNameForMatch(name);
  if (key.length === 0) return undefined;
  return folders.find((folder) => normalizeFolderNameForMatch(folder.name) === key);
}

export function extractEnvHintFromHost(host: string): { tag: 'stg' | 'dev'; word: string } | null {
  const tokens = host.split(/[.-]+/).filter((token) => token.length > 0);
  for (const token of tokens) {
    // 語全体の一致に限定するため、英数字以外の区切りを含む語は除外する
    if (/[^a-z0-9]/i.test(token)) continue;
    const tag = suggestEnvTag(token);
    if (tag === 'stg' || tag === 'dev') {
      return { tag, word: token.toLowerCase() };
    }
  }
  return null;
}

function getFolderChainFromRoot(vault: Vault, folderId: NodeId): FolderNode[] {
  if (folderId === ROOT_ID || !isOnTree(vault, folderId)) return [];
  const node = vault.nodes[folderId];
  if (!node || node.kind !== 'folder') return [];

  const chain: FolderNode[] = [];
  let cur: FolderNode | undefined = node;
  const seen = new Set<NodeId>();
  while (cur && cur.id !== ROOT_ID) {
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    chain.push(cur);
    if (cur.parentId === null) break;
    const parent: TreeNode | undefined = vault.nodes[cur.parentId];
    cur = parent && parent.kind === 'folder' ? parent : undefined;
  }
  chain.reverse();
  return chain;
}

export function computeImportDefaults(vault: Vault, input: ImportDefaultsInput): ImportDefaults {
  const chain = getFolderChainFromRoot(vault, input.openedAt);
  const trimmedIssuer = input.issuer?.trim() ?? '';
  const roleName = input.account?.trim() ?? '';

  if (chain.length >= 3) {
    const [serviceFolder, envFolder, deepFolder] = chain;
    return {
      service: { kind: 'existing', id: serviceFolder!.id, name: serviceFolder!.name },
      env: { kind: 'existing', id: envFolder!.id, name: envFolder!.name },
      deepFolderId: deepFolder!.id,
      deepFolderPath: chain.map((f) => f.name),
      roleName,
    };
  }

  // Service default
  let service: FolderChoice = { kind: 'none' };
  if (chain.length >= 1) {
    const serviceFolder = chain[0]!;
    service = { kind: 'existing', id: serviceFolder.id, name: serviceFolder.name };
  } else if (trimmedIssuer.length > 0) {
    const matched = findMatchingFolder(listRootFolders(vault), trimmedIssuer);
    if (matched) {
      service = { kind: 'existing', id: matched.id, name: matched.name };
    } else {
      service = { kind: 'new', name: trimmedIssuer };
    }
  }

  // Environment default
  let env: FolderChoice = { kind: 'none' };
  if (chain.length >= 2) {
    const envFolder = chain[1]!;
    env = { kind: 'existing', id: envFolder.id, name: envFolder.name };
  } else if (service.kind !== 'none' && input.source?.host) {
    const hint = extractEnvHintFromHost(input.source.host);
    if (hint) {
      if (service.kind === 'existing') {
        const candidates = listChildFolders(vault, service.id);
        const matchedEnv = candidates.find(
          (folder) => (folder.envTag ?? suggestEnvTag(folder.name)) === hint.tag,
        );
        if (matchedEnv) {
          env = { kind: 'existing', id: matchedEnv.id, name: matchedEnv.name };
        } else {
          env = { kind: 'new', name: hint.word };
        }
      } else {
        env = { kind: 'new', name: hint.word };
      }
    }
  }

  return {
    service,
    env,
    deepFolderId: null,
    deepFolderPath: null,
    roleName,
  };
}
