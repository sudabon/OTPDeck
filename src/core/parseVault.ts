import { isValidOtpParams } from './otpParams';
import { checkInvariants } from './tree';
import type { EntryNode, FolderNode, NodeId, TreeNode, Vault } from './types';

export function parseVault(raw: unknown): Vault | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Vault;
  if (v.schemaVersion !== 1 || !v.nodes || typeof v.nodes !== 'object' || Array.isArray(v.nodes))
    return null;
  const nodes: Record<NodeId, TreeNode> = {};
  for (const [key, n] of Object.entries(v.nodes)) {
    if (
      !n ||
      typeof n !== 'object' ||
      Array.isArray(n) ||
      typeof n.id !== 'string' ||
      !n.id ||
      key !== n.id ||
      n.id in Object.prototype ||
      typeof n.name !== 'string' ||
      !Number.isFinite(n.createdAt) ||
      !Number.isFinite(n.updatedAt) ||
      (n.deletedAt !== undefined && !Number.isFinite(n.deletedAt)) ||
      (n.parentId !== null && typeof n.parentId !== 'string') ||
      (n.deletedFrom !== undefined && typeof n.deletedFrom !== 'string')
    )
      return null;
    const base = {
      id: n.id,
      parentId: n.parentId,
      name: n.name,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      ...(n.deletedAt !== undefined && { deletedAt: n.deletedAt }),
      ...(n.deletedFrom !== undefined && { deletedFrom: n.deletedFrom }),
    };
    if (n.kind === 'folder') {
      if (
        !Array.isArray(n.children) ||
        !n.children.every((id) => typeof id === 'string') ||
        (n.envTag !== undefined && !['prod', 'stg', 'dev', 'other'].includes(n.envTag))
      )
        return null;
      const folder: FolderNode = {
        ...base,
        kind: 'folder',
        children: [...n.children],
        ...(n.envTag !== undefined && { envTag: n.envTag }),
      };
      nodes[n.id] = folder;
    } else {
      if (
        n.kind !== 'entry' ||
        [n.issuer, n.account, n.note, n.sourceOrigin].some(
          (s) => s !== undefined && typeof s !== 'string',
        ) ||
        (n.lastUsedAt !== undefined && !Number.isFinite(n.lastUsedAt))
      )
        return null;
      if (!isValidOtpParams(n.otp)) return null;
      const entry: EntryNode = {
        ...base,
        kind: 'entry',
        otp: {
          secret: n.otp.secret,
          algorithm: n.otp.algorithm,
          digits: n.otp.digits,
          period: n.otp.period,
        },
        ...(n.issuer !== undefined && { issuer: n.issuer }),
        ...(n.account !== undefined && { account: n.account }),
        ...(n.note !== undefined && { note: n.note }),
        ...(n.sourceOrigin !== undefined && { sourceOrigin: n.sourceOrigin }),
        ...(n.lastUsedAt !== undefined && { lastUsedAt: n.lastUsedAt }),
      };
      nodes[n.id] = entry;
    }
  }
  const parsed: Vault = { schemaVersion: 1, nodes };
  if (checkInvariants(parsed).length > 0) return null;
  return parsed;
}
