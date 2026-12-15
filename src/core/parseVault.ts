import { isValidOtpParams } from './otpParams';
import { checkInvariants } from './tree';
import type { Vault } from './types';

export function parseVault(raw: unknown): Vault | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Vault;
  if (v.schemaVersion !== 1 || !v.nodes || typeof v.nodes !== 'object' || Array.isArray(v.nodes))
    return null;
  for (const n of Object.values(v.nodes)) {
    if (
      !n ||
      typeof n !== 'object' ||
      Array.isArray(n) ||
      typeof n.id !== 'string' ||
      !n.id ||
      n.id in Object.prototype ||
      typeof n.name !== 'string' ||
      !Number.isFinite(n.createdAt) ||
      !Number.isFinite(n.updatedAt) ||
      (n.deletedAt !== undefined && !Number.isFinite(n.deletedAt)) ||
      (n.parentId !== null && typeof n.parentId !== 'string') ||
      (n.deletedFrom !== undefined && typeof n.deletedFrom !== 'string')
    )
      return null;
    if (n.kind === 'folder') {
      if (
        !Array.isArray(n.children) ||
        !n.children.every((id) => typeof id === 'string') ||
        (n.envTag !== undefined && !['prod', 'stg', 'dev', 'other'].includes(n.envTag))
      )
        return null;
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
    }
  }
  if (checkInvariants(v).length > 0) return null;
  return v;
}
