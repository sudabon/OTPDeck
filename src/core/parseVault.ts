import { invalidOtpField } from './otpParams';
import { checkInvariants, type InvariantViolationCode } from './tree';
import {
  ENV_TAGS,
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type NodeId,
  type Result,
  type TreeNode,
  type Vault,
} from './types';

type VaultIssue = {
  code: 'INVALID_FIELD' | 'UNSUPPORTED_SCHEMA' | InvariantViolationCode;
  field:
    | keyof Vault
    | keyof EntryNode
    | keyof FolderNode
    | 'vault'
    | NonNullable<ReturnType<typeof invalidOtpField>>;
  nodeId?: NodeId;
};

function invalid(
  field: VaultIssue['field'],
  id?: NodeId,
  code: VaultIssue['code'] = 'INVALID_FIELD',
): Result<never, VaultIssue> {
  // バックアップのキーや検証メッセージには任意の平文が入り得る。ID は生成時の形式だけを残す。
  const error: VaultIssue = { code, field };
  if (id && (id === ROOT_ID || /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))
    error.nodeId = id;
  return { ok: false, error };
}

export function parseVault(raw: unknown): Vault | null {
  const result = parseVaultResult(raw);
  return result.ok ? result.value : null;
}

export function parseVaultResult(raw: unknown): Result<Vault, VaultIssue> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid('vault');
  const v = raw as Vault;
  if (Number.isSafeInteger(v.schemaVersion) && v.schemaVersion > 1)
    return invalid('schemaVersion', undefined, 'UNSUPPORTED_SCHEMA');
  if (v.schemaVersion !== 1) return invalid('schemaVersion');
  if (!v.nodes || typeof v.nodes !== 'object' || Array.isArray(v.nodes)) return invalid('nodes');
  const nodes: Record<NodeId, TreeNode> = {};
  for (const [key, n] of Object.entries(v.nodes)) {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return invalid('nodes', key);
    if (!n.id || key !== n.id || n.id in Object.prototype) return invalid('id', key);
    if (typeof n.name !== 'string') return invalid('name', key);
    if (!Number.isFinite(n.createdAt)) return invalid('createdAt', key);
    if (!Number.isFinite(n.updatedAt)) return invalid('updatedAt', key);
    if (n.deletedAt !== undefined && !Number.isFinite(n.deletedAt))
      return invalid('deletedAt', key);
    if (n.parentId !== null && typeof n.parentId !== 'string') return invalid('parentId', key);
    if (n.deletedFrom !== undefined && typeof n.deletedFrom !== 'string')
      return invalid('deletedFrom', key);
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
      if (!Array.isArray(n.children) || !n.children.every((id) => typeof id === 'string'))
        return invalid('children', key);
      if (n.envTag !== undefined && !(ENV_TAGS as readonly string[]).includes(n.envTag))
        return invalid('envTag', key);
      const folder: FolderNode = {
        ...base,
        kind: 'folder',
        children: [...n.children],
        ...(n.envTag !== undefined && { envTag: n.envTag }),
      };
      nodes[n.id] = folder;
    } else {
      if (n.kind !== 'entry') return invalid('kind', key);
      for (const field of ['issuer', 'account', 'note', 'sourceOrigin'] as const)
        if (n[field] !== undefined && typeof n[field] !== 'string') return invalid(field, key);
      if (n.lastUsedAt !== undefined && !Number.isFinite(n.lastUsedAt))
        return invalid('lastUsedAt', key);
      const field = invalidOtpField(n.otp);
      if (field) return invalid(field, key);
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
  const violation = checkInvariants(parsed)[0];
  if (violation) return invalid('nodes', violation.nodeId, violation.code);
  return { ok: true, value: parsed };
}
