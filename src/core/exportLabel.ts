import { getPath, isOnTree } from './tree';
import { ROOT_ID, type Vault, type EntryNode, type OtpParams } from './types';
const pad = (n: number) => String(n).padStart(2, '0');
export function localDate(date: Date) {
  const day = [
    String(date.getFullYear()).padStart(4, '0'),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-');
  return {
    day,
    compact: day.replaceAll('-', ''),
    minute: day + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()),
  };
}
export function defaultLabel(v: Vault, id: string) {
  const e = v.nodes[id];
  if (e?.kind !== 'entry') throw new Error('INVALID_ENTRY');
  const [service, ...path] = getPath(v, id);
  return {
    issuer: e.issuer?.trim() || service?.trim() || '',
    account: e.account?.trim() || [...path, e.name].join(' / ').trim(),
  };
}
export type ExportLabel = ReturnType<typeof defaultLabel>;
export function envNameFor(v: Vault, id: string) {
  let parent = v.nodes[id]?.parentId;
  while (parent && parent !== ROOT_ID) {
    const node = v.nodes[parent];
    if (node?.kind !== 'folder') break;
    if (node.envTag) return node.name;
    parent = node.parentId;
  }
  return '';
}
export function applyEnvPrefix(account: string, envName: string) {
  const prefix = envName + ' / ';
  return envName && account && !account.startsWith(prefix) ? prefix + account : account;
}
export function isNonStandard(p: OtpParams) {
  return p.algorithm !== 'SHA1' || p.digits !== 6 || p.period !== 30;
}
export function collectExportTargets(v: Vault, id: string): EntryNode[] {
  if (!isOnTree(v, id)) return [];
  const node = v.nodes[id]!;
  return node.kind === 'entry'
    ? [node]
    : node.children.flatMap((child) => collectExportTargets(v, child));
}
export function pngFilename({ issuer, account }: ExportLabel) {
  const name = [issuer, account]
    .filter(Boolean)
    .join('-')
    .replace(/[\\/:*?"<>|\p{Cc}\s]/gu, '_');
  return 'totp-tree-qr-' + Array.from(name).slice(0, 83).join('') + '.png';
}
