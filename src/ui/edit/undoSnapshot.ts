import type { EntryNode, FolderNode, NodeId, TreeNode, Vault } from '../../core/types';

function sameArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sameNodeIgnoringUsage(a: TreeNode, b: TreeNode): boolean {
  if (
    a.id !== b.id ||
    a.kind !== b.kind ||
    a.parentId !== b.parentId ||
    a.name !== b.name ||
    a.createdAt !== b.createdAt ||
    a.deletedAt !== b.deletedAt ||
    a.deletedFrom !== b.deletedFrom
  ) {
    return false;
  }

  if (a.kind === 'folder') {
    const fb = b as FolderNode;
    return a.envTag === fb.envTag && sameArray(a.children, fb.children);
  }

  const eb = b as EntryNode;
  return (
    a.issuer === eb.issuer &&
    a.account === eb.account &&
    a.note === eb.note &&
    a.sourceOrigin === eb.sourceOrigin &&
    a.otp.secret === eb.otp.secret &&
    a.otp.algorithm === eb.otp.algorithm &&
    a.otp.digits === eb.otp.digits &&
    a.otp.period === eb.otp.period
  );
}

/**
 * lastUsedAt と updatedAt を除いて2つのボールトが同一かどうかを判定する。
 * コピーによる最終使用時刻の保存だけを挟んだ場合に「元に戻す」を許可するために使う。
 */
export function sameIgnoringUsage(a: Vault, b: Vault): boolean {
  if (a.schemaVersion !== b.schemaVersion) return false;
  const keysA = Object.keys(a.nodes);
  const keysB = Object.keys(b.nodes);
  if (keysA.length !== keysB.length) return false;

  for (const id of keysA) {
    const nodeA = a.nodes[id];
    const nodeB = b.nodes[id];
    if (!nodeA || !nodeB) return false;
    if (!sameNodeIgnoringUsage(nodeA, nodeB)) return false;
  }
  return true;
}

/**
 * before をベースに、current にも残っているエントリの lastUsedAt を新しい方へそろえる。
 */
export function withLatestUsage(before: Vault, current: Vault): Vault {
  const nextNodes: Record<NodeId, TreeNode> = {};
  for (const [id, node] of Object.entries(before.nodes)) {
    if (node.kind === 'entry') {
      const curNode = current.nodes[id];
      if (curNode && curNode.kind === 'entry') {
        const latest =
          node.lastUsedAt !== undefined && curNode.lastUsedAt !== undefined
            ? Math.max(node.lastUsedAt, curNode.lastUsedAt)
            : (curNode.lastUsedAt ?? node.lastUsedAt);
        const cloned: EntryNode = { ...node, otp: { ...node.otp } };
        if (latest !== undefined) {
          cloned.lastUsedAt = latest;
        } else {
          delete cloned.lastUsedAt;
        }
        nextNodes[id] = cloned;
      } else {
        nextNodes[id] = { ...node, otp: { ...node.otp } };
      }
    } else {
      nextNodes[id] = { ...node, children: [...node.children] };
    }
  }
  return {
    schemaVersion: before.schemaVersion,
    nodes: nextNodes,
  };
}
