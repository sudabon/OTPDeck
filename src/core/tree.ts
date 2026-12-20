import { isValidOtpParams } from './otpParams';
import {
  MAX_FOLDER_DEPTH,
  ROOT_ID,
  type EntryNode,
  type EnvTag,
  type FolderNode,
  type NodeId,
  type OtpParams,
  type Result,
  type TreeError,
  type TreeErrorCode,
  type TreeNode,
  type Vault,
} from './types';

export interface TreeContext {
  now?: number;
  genId?: () => NodeId;
}

export interface EntryInit {
  name: string;
  otp: OtpParams;
  issuer?: string;
  account?: string;
  note?: string;
  sourceOrigin?: string;
}

export interface EntryPatch {
  name?: string;
  otp?: OtpParams;
  issuer?: string | undefined;
  account?: string | undefined;
  note?: string | undefined;
  sourceOrigin?: string | undefined;
  lastUsedAt?: number | undefined;
}

export type InvariantViolationCode =
  | 'MISSING_ROOT'
  | 'INVALID_ROOT'
  | 'ID_MISMATCH'
  | 'MISSING_CHILD'
  | 'DUPLICATE_CHILD'
  | 'PARENT_MISMATCH'
  | 'ORPHAN_NODE'
  | 'CYCLE'
  | 'DEPTH_EXCEEDED'
  | 'ENTRY_HAS_CHILDREN'
  | 'TRASH_IN_CHILDREN';

export interface InvariantViolation {
  code: InvariantViolationCode;
  nodeId?: NodeId;
  message: string;
}

function resolveNow(ctx?: TreeContext): number {
  return ctx?.now ?? Date.now();
}

function resolveId(ctx?: TreeContext): NodeId {
  return ctx?.genId ? ctx.genId() : globalThis.crypto.randomUUID();
}

function err(code: TreeErrorCode, nodeId?: NodeId): Result<never, TreeError> {
  return nodeId !== undefined
    ? { ok: false, error: { code, nodeId } }
    : { ok: false, error: { code } };
}

function ok(value: Vault): Result<Vault, TreeError> {
  return { ok: true, value };
}

function normalizeName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clampInsertIndex(index: number | undefined, length: number): number {
  if (index === undefined) return length;
  const int = Math.trunc(index);
  if (int < 0) return 0;
  if (int > length) return length;
  return int;
}

function dedupeIds(ids: NodeId[]): NodeId[] {
  const seen = new Set<NodeId>();
  const out: NodeId[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function isStrictAncestor(v: Vault, ancestorId: NodeId, nodeId: NodeId): boolean {
  const seen = new Set<NodeId>([nodeId]);
  let cur = v.nodes[nodeId];
  while (cur && cur.parentId !== null) {
    if (cur.deletedAt !== undefined) return false;
    const pid = cur.parentId;
    if (pid === ancestorId) return true;
    if (seen.has(pid)) return false;
    seen.add(pid);
    cur = v.nodes[pid];
  }
  return false;
}

function dedupeAndPruneDescendants(v: Vault, ids: NodeId[]): NodeId[] {
  const unique = dedupeIds(ids);
  const idSet = new Set(unique);
  return unique.filter((id) => {
    const seen = new Set<NodeId>([id]);
    let cur = v.nodes[id];
    while (cur && cur.parentId !== null) {
      if (cur.deletedAt !== undefined) break;
      const pid = cur.parentId;
      if (idSet.has(pid)) return false;
      if (seen.has(pid)) break;
      seen.add(pid);
      cur = v.nodes[pid];
    }
    return true;
  });
}

function collectSubtreeIds(nodes: Record<NodeId, TreeNode>, rootId: NodeId): NodeId[] {
  const result: NodeId[] = [];
  const stack: NodeId[] = [rootId];
  const seen = new Set<NodeId>();
  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (seen.has(curId)) continue;
    seen.add(curId);
    const node = nodes[curId];
    if (!node) continue;
    result.push(curId);
    if (node.kind === 'folder') {
      for (const childId of node.children) {
        stack.push(childId);
      }
    }
  }
  return result;
}

export function createEmptyVault(ctx?: TreeContext): Vault {
  const now = resolveNow(ctx);
  return {
    schemaVersion: 1,
    nodes: {
      [ROOT_ID]: {
        id: ROOT_ID,
        kind: 'folder',
        parentId: null,
        name: '',
        children: [],
        createdAt: now,
        updatedAt: now,
      },
    },
  };
}

export function isOnTree(v: Vault, id: NodeId): boolean {
  const start = v.nodes[id];
  if (!start) return false;
  const seen = new Set<NodeId>();
  let cur: TreeNode | undefined = start;
  while (cur) {
    if (cur.deletedAt !== undefined) return false;
    if (cur.id === ROOT_ID) return cur.kind === 'folder';
    if (cur.parentId === null) return false;
    if (seen.has(cur.id)) return false;
    seen.add(cur.id);
    cur = v.nodes[cur.parentId];
  }
  return false;
}

export function getPath(v: Vault, id: NodeId): string[] {
  if (!isOnTree(v, id)) return [];
  const names: string[] = [];
  let cur = v.nodes[id];
  while (cur && cur.parentId !== null) {
    const parent = v.nodes[cur.parentId];
    if (!parent || parent.id === ROOT_ID) break;
    names.push(parent.name);
    cur = parent;
  }
  names.reverse();
  return names;
}

export function folderDepth(v: Vault, id: NodeId): number {
  if (!isOnTree(v, id)) return -1;
  let depth = 0;
  let cur = v.nodes[id];
  while (cur && cur.id !== ROOT_ID && cur.parentId !== null) {
    depth += 1;
    cur = v.nodes[cur.parentId];
  }
  return depth;
}

export function subtreeFolderHeight(v: Vault, id: NodeId): number {
  const node = v.nodes[id];
  if (!node || node.kind !== 'folder') return 0;
  let maxChild = 0;
  for (const childId of node.children) {
    const childHeight = subtreeFolderHeight(v, childId);
    if (childHeight > maxChild) maxChild = childHeight;
  }
  return 1 + maxChild;
}

export function countEntries(v: Vault, id: NodeId): number {
  if (!isOnTree(v, id)) return 0;
  const node = v.nodes[id];
  if (!node || node.kind !== 'folder') return 0;
  let total = 0;
  for (const childId of node.children) {
    const child = v.nodes[childId];
    if (!child || child.deletedAt !== undefined) continue;
    if (child.kind === 'entry') {
      total += 1;
    } else {
      total += countEntries(v, childId);
    }
  }
  return total;
}

export function listTrash(v: Vault): TreeNode[] {
  return Object.values(v.nodes)
    .filter((node) => node.deletedAt !== undefined)
    .sort((a, b) => b.deletedAt! - a.deletedAt! || a.id.localeCompare(b.id));
}

export function checkInvariants(v: Vault): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const root = v.nodes[ROOT_ID];

  if (!root) {
    violations.push({ code: 'MISSING_ROOT', nodeId: ROOT_ID, message: 'Root node is missing' });
  } else if (
    root.kind !== 'folder' ||
    root.id !== ROOT_ID ||
    root.parentId !== null ||
    root.deletedAt !== undefined ||
    root.deletedFrom !== undefined ||
    root.envTag !== undefined
  ) {
    violations.push({ code: 'INVALID_ROOT', nodeId: ROOT_ID, message: 'Root node is invalid' });
  }

  const listedInParents = new Map<NodeId, NodeId[]>();

  for (const [key, node] of Object.entries(v.nodes)) {
    if (node.id !== key) {
      violations.push({
        code: 'ID_MISMATCH',
        nodeId: key,
        message: `Node key "${key}" does not match node.id "${node.id}"`,
      });
    }

    if (node.kind === 'entry') {
      if ('children' in node && (node as { children?: unknown }).children !== undefined) {
        violations.push({
          code: 'ENTRY_HAS_CHILDREN',
          nodeId: node.id,
          message: `Entry "${node.id}" must not have children`,
        });
      }
      continue;
    }

    const seenInFolder = new Set<NodeId>();
    for (const childId of node.children) {
      if (seenInFolder.has(childId)) {
        violations.push({
          code: 'DUPLICATE_CHILD',
          nodeId: childId,
          message: `Child "${childId}" appears multiple times in folder "${node.id}"`,
        });
        continue;
      }
      seenInFolder.add(childId);

      const child = v.nodes[childId];
      if (!child) {
        violations.push({
          code: 'MISSING_CHILD',
          nodeId: childId,
          message: `Folder "${node.id}" references missing child "${childId}"`,
        });
        continue;
      }

      const parents = listedInParents.get(childId) ?? [];
      parents.push(node.id);
      listedInParents.set(childId, parents);

      if (child.deletedAt !== undefined) {
        violations.push({
          code: 'TRASH_IN_CHILDREN',
          nodeId: childId,
          message: `Trashed node "${childId}" must not be in folder "${node.id}" children`,
        });
      }

      if (child.parentId !== node.id) {
        violations.push({
          code: 'PARENT_MISMATCH',
          nodeId: childId,
          message: `Child "${childId}" parentId does not match folder "${node.id}"`,
        });
      }
    }
  }

  for (const node of Object.values(v.nodes)) {
    if (node.id === ROOT_ID) continue;
    const parents = listedInParents.get(node.id) ?? [];

    if (node.deletedAt !== undefined) {
      if (node.parentId === null) {
        violations.push({
          code: 'PARENT_MISMATCH',
          nodeId: node.id,
          message: `Non-root trashed node "${node.id}" has null parentId`,
        });
      }
      continue;
    }

    if (node.parentId === null) {
      violations.push({
        code: 'PARENT_MISMATCH',
        nodeId: node.id,
        message: `Non-root node "${node.id}" has null parentId`,
      });
    }

    if (parents.length === 0) {
      violations.push({
        code: 'ORPHAN_NODE',
        nodeId: node.id,
        message: `Node "${node.id}" is not listed in any folder's children`,
      });
    } else if (parents.length > 1) {
      violations.push({
        code: 'DUPLICATE_CHILD',
        nodeId: node.id,
        message: `Node "${node.id}" is listed in multiple folders`,
      });
    }
  }

  const visited = new Set<NodeId>();
  const visiting = new Set<NodeId>();
  const reportedCycles = new Set<NodeId>();

  const walk = (node: TreeNode, folderDepthVal: number) => {
    if (visiting.has(node.id)) {
      if (!reportedCycles.has(node.id)) {
        reportedCycles.add(node.id);
        violations.push({
          code: 'CYCLE',
          nodeId: node.id,
          message: `Cycle detected involving node "${node.id}"`,
        });
      }
      return;
    }
    if (visited.has(node.id)) return;

    visiting.add(node.id);
    if (node.kind === 'folder') {
      if (folderDepthVal > MAX_FOLDER_DEPTH) {
        violations.push({
          code: 'DEPTH_EXCEEDED',
          nodeId: node.id,
          message: `Folder "${node.id}" exceeds max depth ${MAX_FOLDER_DEPTH}`,
        });
      }
      for (const childId of node.children) {
        const child = v.nodes[childId];
        if (!child) continue;
        walk(child, child.kind === 'folder' ? folderDepthVal + 1 : folderDepthVal);
      }
    }
    visiting.delete(node.id);
    visited.add(node.id);
  };

  if (root && root.kind === 'folder') {
    walk(root, 0);
  }

  for (const node of Object.values(v.nodes)) {
    if (node.deletedAt !== undefined) {
      walk(node, node.kind === 'folder' ? 1 : 0);
    }
  }

  for (const node of Object.values(v.nodes)) {
    if (!visited.has(node.id)) {
      walk(node, node.kind === 'folder' ? 1 : 0);
    }
  }

  for (const node of Object.values(v.nodes)) {
    if (node.id === ROOT_ID) continue;
    const seen = new Set<NodeId>([node.id]);
    let cur: TreeNode | undefined = node;
    while (cur && cur.parentId !== null) {
      if (cur.deletedAt !== undefined) break;
      const nextId: NodeId = cur.parentId;
      if (seen.has(nextId)) {
        if (!reportedCycles.has(nextId)) {
          reportedCycles.add(nextId);
          violations.push({
            code: 'CYCLE',
            nodeId: nextId,
            message: `Parent cycle detected involving node "${nextId}"`,
          });
        }
        break;
      }
      seen.add(nextId);
      cur = v.nodes[nextId];
    }
  }

  return violations;
}

export function assertInvariants(v: Vault): void {
  const violations = checkInvariants(v);
  if (violations.length > 0) {
    const summary = violations.map((item) => `${item.code}(${item.nodeId ?? ''})`).join(', ');
    throw new Error(`Vault invariant violation: ${summary}`);
  }
}

export function createFolder(
  v: Vault,
  parentId: NodeId,
  name: string,
  index?: number,
  envTag?: EnvTag,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, parentId)) return err('NOT_FOUND', parentId);
  const parent = v.nodes[parentId]!;
  if (parent.kind !== 'folder') return err('INVALID_TARGET', parentId);

  const trimmed = normalizeName(name);
  if (trimmed === null) return err('INVALID_TARGET');

  if (folderDepth(v, parentId) + 1 > MAX_FOLDER_DEPTH) {
    return err('DEPTH_EXCEEDED', parentId);
  }

  const now = resolveNow(ctx);
  const id = resolveId(ctx);
  const newFolder: FolderNode = {
    id,
    kind: 'folder',
    parentId,
    name: trimmed,
    children: [],
    createdAt: now,
    updatedAt: now,
  };
  if (envTag !== undefined) {
    newFolder.envTag = envTag;
  }

  const pos = clampInsertIndex(index, parent.children.length);
  const nextChildren = [...parent.children];
  nextChildren.splice(pos, 0, id);

  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [parentId]: {
        ...parent,
        children: nextChildren,
        updatedAt: now,
      },
      [id]: newFolder,
    },
  });
}

export function addEntry(
  v: Vault,
  parentId: NodeId,
  init: EntryInit,
  index?: number,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, parentId)) return err('NOT_FOUND', parentId);
  const parent = v.nodes[parentId]!;
  if (parent.kind !== 'folder') return err('INVALID_TARGET', parentId);

  const trimmed = normalizeName(init.name);
  if (trimmed === null || !isValidOtpParams(init.otp)) return err('INVALID_TARGET');

  const now = resolveNow(ctx);
  const id = resolveId(ctx);
  const entry: EntryNode = {
    id,
    kind: 'entry',
    parentId,
    name: trimmed,
    otp: { ...init.otp },
    createdAt: now,
    updatedAt: now,
  };
  if (init.issuer !== undefined) entry.issuer = init.issuer;
  if (init.account !== undefined) entry.account = init.account;
  if (init.note !== undefined) entry.note = init.note;
  if (init.sourceOrigin !== undefined) entry.sourceOrigin = init.sourceOrigin;

  const pos = clampInsertIndex(index, parent.children.length);
  const nextChildren = [...parent.children];
  nextChildren.splice(pos, 0, id);

  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [parentId]: {
        ...parent,
        children: nextChildren,
        updatedAt: now,
      },
      [id]: entry,
    },
  });
}

export function rename(
  v: Vault,
  id: NodeId,
  name: string,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, id)) return err('NOT_FOUND', id);
  if (id === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);

  const trimmed = normalizeName(name);
  if (trimmed === null) return err('INVALID_TARGET', id);

  const now = resolveNow(ctx);
  const node = v.nodes[id]!;
  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [id]: {
        ...node,
        name: trimmed,
        updatedAt: now,
      },
    },
  });
}

export function reorder(
  v: Vault,
  parentId: NodeId,
  from: number,
  to: number,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, parentId)) return err('NOT_FOUND', parentId);
  const parent = v.nodes[parentId]!;
  if (parent.kind !== 'folder') return err('INVALID_TARGET', parentId);

  if (!Number.isInteger(from) || from < 0 || from >= parent.children.length) {
    return err('INVALID_TARGET', parentId);
  }

  const clampedTo = Math.max(0, Math.min(parent.children.length - 1, Math.trunc(to)));
  const nextChildren = [...parent.children];
  const [moved] = nextChildren.splice(from, 1);
  nextChildren.splice(clampedTo, 0, moved!);

  const now = resolveNow(ctx);
  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [parentId]: {
        ...parent,
        children: nextChildren,
        updatedAt: now,
      },
    },
  });
}

export function setEnvTag(
  v: Vault,
  folderId: NodeId,
  tag?: EnvTag,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, folderId)) return err('NOT_FOUND', folderId);
  if (folderId === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);

  const node = v.nodes[folderId]!;
  if (node.kind !== 'folder') return err('INVALID_TARGET', folderId);

  const now = resolveNow(ctx);
  const nextFolder: FolderNode = { ...node, updatedAt: now };
  if (tag === undefined) {
    delete nextFolder.envTag;
  } else {
    nextFolder.envTag = tag;
  }

  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [folderId]: nextFolder,
    },
  });
}

export function updateEntry(
  v: Vault,
  id: NodeId,
  patch: EntryPatch,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, id)) return err('NOT_FOUND', id);
  const node = v.nodes[id]!;
  if (node.kind !== 'entry') return err('INVALID_TARGET', id);

  let nextName = node.name;
  let hasContentChange = false;

  if ('name' in patch && patch.name !== undefined) {
    const trimmed = normalizeName(patch.name);
    if (trimmed === null) return err('INVALID_TARGET', id);
    nextName = trimmed;
    hasContentChange = true;
  }

  const nextEntry: EntryNode = { ...node, name: nextName };

  if ('otp' in patch && patch.otp !== undefined) {
    if (!isValidOtpParams(patch.otp)) return err('INVALID_TARGET', id);
    nextEntry.otp = { ...patch.otp };
    hasContentChange = true;
  }

  if ('issuer' in patch) {
    hasContentChange = true;
    if (patch.issuer === undefined) {
      delete nextEntry.issuer;
    } else {
      nextEntry.issuer = patch.issuer;
    }
  }

  if ('account' in patch) {
    hasContentChange = true;
    if (patch.account === undefined) {
      delete nextEntry.account;
    } else {
      nextEntry.account = patch.account;
    }
  }

  if ('note' in patch) {
    hasContentChange = true;
    if (patch.note === undefined) {
      delete nextEntry.note;
    } else {
      nextEntry.note = patch.note;
    }
  }

  if ('sourceOrigin' in patch) {
    hasContentChange = true;
    if (patch.sourceOrigin === undefined) {
      delete nextEntry.sourceOrigin;
    } else {
      nextEntry.sourceOrigin = patch.sourceOrigin;
    }
  }

  if ('lastUsedAt' in patch) {
    if (patch.lastUsedAt === undefined) {
      delete nextEntry.lastUsedAt;
    } else {
      nextEntry.lastUsedAt = patch.lastUsedAt;
    }
  }

  if (hasContentChange) {
    nextEntry.updatedAt = resolveNow(ctx);
  }

  return ok({
    ...v,
    nodes: {
      ...v.nodes,
      [id]: nextEntry,
    },
  });
}

export function move(
  v: Vault,
  ids: NodeId[],
  targetId: NodeId,
  index?: number,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, targetId)) return err('NOT_FOUND', targetId);
  for (const id of ids) {
    if (!isOnTree(v, id)) return err('NOT_FOUND', id);
  }

  if (ids.length === 0) return err('INVALID_TARGET');
  const target = v.nodes[targetId]!;
  if (target.kind !== 'folder') return err('INVALID_TARGET', targetId);
  for (const id of ids) {
    if (id === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);
  }

  const pruned = dedupeAndPruneDescendants(v, ids);

  for (const id of pruned) {
    if (id === targetId || isStrictAncestor(v, id, targetId)) {
      return err('CYCLE', id);
    }
  }

  const targetDepth = folderDepth(v, targetId);
  for (const id of pruned) {
    if (targetDepth + subtreeFolderHeight(v, id) > MAX_FOLDER_DEPTH) {
      return err('DEPTH_EXCEEDED', id);
    }
  }

  const now = resolveNow(ctx);
  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };
  const movedSet = new Set(pruned);

  const affectedParents = new Set<NodeId>();
  for (const id of pruned) {
    const node = v.nodes[id]!;
    if (node.parentId !== null) {
      affectedParents.add(node.parentId);
    }
  }

  for (const pid of affectedParents) {
    const parent = nextNodes[pid] as FolderNode;
    nextNodes[pid] = {
      ...parent,
      children: parent.children.filter((cid) => !movedSet.has(cid)),
      updatedAt: now,
    };
  }

  const currentTarget = nextNodes[targetId] as FolderNode;
  const pos = clampInsertIndex(index, currentTarget.children.length);
  const nextTargetChildren = [...currentTarget.children];
  nextTargetChildren.splice(pos, 0, ...pruned);

  nextNodes[targetId] = {
    ...currentTarget,
    children: nextTargetChildren,
    updatedAt: now,
  };

  for (const id of pruned) {
    const node = nextNodes[id]!;
    nextNodes[id] = {
      ...node,
      parentId: targetId,
      updatedAt: now,
    };
  }

  return ok({ ...v, nodes: nextNodes });
}

export function wrapInNewFolder(
  v: Vault,
  ids: NodeId[],
  name: string,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  for (const id of ids) {
    if (!isOnTree(v, id)) return err('NOT_FOUND', id);
  }

  if (ids.length === 0) return err('INVALID_TARGET');
  for (const id of ids) {
    if (id === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);
  }

  const trimmed = normalizeName(name);
  if (trimmed === null) return err('INVALID_TARGET');

  const unique = dedupeIds(ids);
  const parentId = v.nodes[unique[0]!]!.parentId!;
  for (const id of unique) {
    if (v.nodes[id]!.parentId !== parentId) {
      return err('NOT_SAME_PARENT', id);
    }
  }

  const newFolderDepth = folderDepth(v, parentId) + 1;
  if (newFolderDepth > MAX_FOLDER_DEPTH) {
    return err('DEPTH_EXCEEDED', parentId);
  }
  for (const id of unique) {
    if (newFolderDepth + subtreeFolderHeight(v, id) > MAX_FOLDER_DEPTH) {
      return err('DEPTH_EXCEEDED', id);
    }
  }

  const now = resolveNow(ctx);
  const newFolderId = resolveId(ctx);
  const parent = v.nodes[parentId] as FolderNode;
  const selectedSet = new Set(unique);
  const orderedChildren = parent.children.filter((cid) => selectedSet.has(cid));
  const firstIdx = parent.children.findIndex((cid) => selectedSet.has(cid));

  const nextParentChildren = [
    ...parent.children.slice(0, firstIdx),
    newFolderId,
    ...parent.children.slice(firstIdx).filter((cid) => !selectedSet.has(cid)),
  ];

  const newFolder: FolderNode = {
    id: newFolderId,
    kind: 'folder',
    parentId,
    name: trimmed,
    children: orderedChildren,
    createdAt: now,
    updatedAt: now,
  };

  const nextNodes: Record<NodeId, TreeNode> = {
    ...v.nodes,
    [parentId]: {
      ...parent,
      children: nextParentChildren,
      updatedAt: now,
    },
    [newFolderId]: newFolder,
  };

  for (const cid of orderedChildren) {
    const child = v.nodes[cid]!;
    nextNodes[cid] = {
      ...child,
      parentId: newFolderId,
      updatedAt: now,
    };
  }

  return ok({ ...v, nodes: nextNodes });
}

export function dissolveFolder(
  v: Vault,
  folderId: NodeId,
  ctx?: TreeContext,
): Result<Vault, TreeError> {
  if (!isOnTree(v, folderId)) return err('NOT_FOUND', folderId);
  if (folderId === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);

  const folder = v.nodes[folderId]!;
  if (folder.kind !== 'folder') return err('INVALID_TARGET', folderId);

  const now = resolveNow(ctx);
  const parentId = folder.parentId!;
  const parent = v.nodes[parentId] as FolderNode;
  const idx = parent.children.indexOf(folderId);
  const nextParentChildren = [
    ...parent.children.slice(0, idx),
    ...folder.children,
    ...parent.children.slice(idx + 1),
  ];

  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };
  delete nextNodes[folderId];

  nextNodes[parentId] = {
    ...parent,
    children: nextParentChildren,
    updatedAt: now,
  };

  for (const cid of folder.children) {
    const child = v.nodes[cid]!;
    nextNodes[cid] = {
      ...child,
      parentId,
      updatedAt: now,
    };
  }

  return ok({ ...v, nodes: nextNodes });
}

// 選択範囲の最上位だけを親の children から外す。子孫は内部の親子関係を保ったままゴミ箱に移す。
export function trash(v: Vault, ids: NodeId[], ctx?: TreeContext): Result<Vault, TreeError> {
  for (const id of ids) {
    if (!isOnTree(v, id)) return err('NOT_FOUND', id);
  }

  if (ids.length === 0) return err('INVALID_TARGET');
  for (const id of ids) {
    if (id === ROOT_ID) return err('INVALID_TARGET', ROOT_ID);
  }

  const pruned = dedupeAndPruneDescendants(v, ids);
  const prunedSet = new Set(pruned);
  const now = resolveNow(ctx);
  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };

  const affectedParents = new Set<NodeId>();
  for (const id of pruned) {
    const node = v.nodes[id]!;
    if (node.parentId !== null) affectedParents.add(node.parentId);
  }

  for (const pid of affectedParents) {
    const parent = nextNodes[pid] as FolderNode;
    nextNodes[pid] = {
      ...parent,
      children: parent.children.filter((cid) => !prunedSet.has(cid)),
      updatedAt: now,
    };
  }

  for (const id of pruned) {
    const node = nextNodes[id]!;
    nextNodes[id] = {
      ...node,
      deletedAt: now,
      deletedFrom: node.parentId!,
      updatedAt: now,
    };
  }

  return ok({ ...v, nodes: nextNodes });
}

export function restore(v: Vault, ids: NodeId[], ctx?: TreeContext): Result<Vault, TreeError> {
  for (const id of ids) {
    if (!v.nodes[id]) return err('NOT_FOUND', id);
  }

  if (ids.length === 0) return err('INVALID_TARGET');
  for (const id of ids) {
    if (v.nodes[id]!.deletedAt === undefined) return err('INVALID_TARGET', id);
  }

  const unique = dedupeIds(ids);
  // 元の親（deletedFrom）が同時に復元される場合は、渡された順によらず親を先に復元する。
  const uniqueSet = new Set(unique);
  const ordered: NodeId[] = [];
  const visited = new Set<NodeId>();
  const visiting = new Set<NodeId>();
  const visit = (id: NodeId) => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const origParent = v.nodes[id]?.deletedFrom;
    if (origParent !== undefined && uniqueSet.has(origParent)) {
      visit(origParent);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };
  for (const id of unique) {
    visit(id);
  }

  const now = resolveNow(ctx);
  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };
  const working: Vault = { ...v, nodes: nextNodes };

  for (const id of ordered) {
    const node = nextNodes[id]!;
    const origParentId = node.deletedFrom;
    // 元の親がツリー上にない場合や、配下を含めて深さの上限を超える場合はホームへ戻す。
    let destId: NodeId = ROOT_ID;

    if (origParentId !== undefined && isOnTree(working, origParentId)) {
      const origParent = nextNodes[origParentId];
      if (
        origParent &&
        origParent.kind === 'folder' &&
        folderDepth(working, origParentId) + subtreeFolderHeight(working, id) <= MAX_FOLDER_DEPTH
      ) {
        destId = origParentId;
      }
    }

    const dest = nextNodes[destId] as FolderNode;
    const restoredNode: TreeNode = {
      ...node,
      parentId: destId,
      updatedAt: now,
    };
    delete restoredNode.deletedAt;
    delete restoredNode.deletedFrom;

    nextNodes[id] = restoredNode;
    nextNodes[destId] = {
      ...dest,
      children: [...dest.children, id],
      updatedAt: now,
    };
  }

  return ok(working);
}

export function purge(v: Vault, ids: NodeId[], ctx?: TreeContext): Result<Vault, TreeError> {
  void ctx;
  for (const id of ids) {
    if (!v.nodes[id]) return err('NOT_FOUND', id);
  }

  if (ids.length === 0) return err('INVALID_TARGET');
  for (const id of ids) {
    if (v.nodes[id]!.deletedAt === undefined) return err('INVALID_TARGET', id);
  }

  const unique = dedupeIds(ids);
  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };
  for (const id of unique) {
    for (const subId of collectSubtreeIds(nextNodes, id)) {
      delete nextNodes[subId];
    }
  }

  return ok({ ...v, nodes: nextNodes });
}

export function emptyTrash(v: Vault, ctx?: TreeContext): Result<Vault, TreeError> {
  void ctx;
  const trashedRoots = Object.values(v.nodes).filter((node) => node.deletedAt !== undefined);
  if (trashedRoots.length === 0) {
    return ok({ ...v, nodes: { ...v.nodes } });
  }

  const nextNodes: Record<NodeId, TreeNode> = { ...v.nodes };
  for (const node of trashedRoots) {
    for (const subId of collectSubtreeIds(nextNodes, node.id)) {
      delete nextNodes[subId];
    }
  }

  return ok({ ...v, nodes: nextNodes });
}
