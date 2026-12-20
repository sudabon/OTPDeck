import { isOnTree } from './tree';
import type { EnvTag, NodeId, TreeNode, Vault } from './types';

export function effectiveEnvTag(v: Vault, id: NodeId): EnvTag | undefined {
  if (!isOnTree(v, id)) return undefined;

  let cur: TreeNode | undefined = v.nodes[id];
  while (cur) {
    if (cur.kind === 'folder' && cur.envTag !== undefined) {
      return cur.envTag;
    }
    if (cur.parentId === null) break;
    cur = v.nodes[cur.parentId];
  }

  return undefined;
}

const SUGGESTION_RULES: ReadonlyArray<{
  tag: Exclude<EnvTag, 'other'>;
  words: readonly string[];
  substrings: readonly string[];
}> = [
  { tag: 'prod', words: ['prod', 'production', 'prd'], substrings: ['本番'] },
  { tag: 'stg', words: ['stg', 'staging', 'stage', 'qa', 'uat'], substrings: ['検証'] },
  { tag: 'dev', words: ['dev', 'develop', 'local', 'test', 'sandbox'], substrings: ['開発'] },
];

export function suggestEnvTag(name: string): EnvTag | undefined {
  const lower = name.toLowerCase();
  const words = new Set(lower.split(/[^a-z0-9]+/).filter((w) => w.length > 0));

  for (const rule of SUGGESTION_RULES) {
    if (rule.words.some((w) => words.has(w))) {
      return rule.tag;
    }
    if (rule.substrings.some((sub) => lower.includes(sub))) {
      return rule.tag;
    }
  }

  return undefined;
}
