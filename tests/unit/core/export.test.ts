import { test, expect } from 'vitest';
import fc from 'fast-check';
import {
  applyEnvPrefix,
  collectExportTargets,
  defaultLabel,
  envNameFor,
  isNonStandard,
  localDate,
  pngFilename,
} from '../../../src/core/exportLabel';
import { buildOtpauth } from '../../../src/core/otpauth';
import { parseVault } from '../../../src/core/parseVault';
import { parseBulkText } from '../../../src/core/bulkImport';
import { buildUriList } from '../../../src/core/uriList';
import { mergeBackupAsFolder } from '../../../src/core/restore';
import {
  addEntry,
  assertInvariants,
  createEmptyVault,
  createFolder,
  trash,
} from '../../../src/core/tree';
import type { Result, Vault, FolderNode } from '../../../src/core/types';
const otp = { algorithm: 'SHA1', digits: 6, period: 30, secret: 'JBSWY3DPEHPK3PXP' } as const;
function value(r: Result<Vault, unknown>) {
  if (!r.ok) throw Error();
  return r.value;
}
function sample(depth = 2, count = 1) {
  let v = createEmptyVault(),
    parent = 'root';
  for (let i = 0; i < depth; i++) {
    const name = ['Service', 'prod', 'sub'][i]!;
    v = value(
      createFolder(v, parent, name, undefined, i === 1 ? 'prod' : undefined, { genId: () => name }),
    );
    parent = name;
  }
  for (let i = 0; i < count; i++)
    v = value(addEntry(v, parent, { name: 'admin', otp }, undefined, { genId: () => String(i) }));
  return v;
}
test('日付境界', () => {
  expect(localDate(new Date(2026, 11, 11, 23, 59))).toEqual({
    day: '2026-12-11',
    compact: '20261211',
    minute: '2026-12-11 23:59',
  });
  expect(localDate(new Date(2026, 11, 12))).toEqual({
    day: '2026-12-12',
    compact: '20261212',
    minute: '2026-12-12 00:00',
  });
});
test('ラベル、環境、設定、ファイル名', () => {
  const v = sample();
  expect(defaultLabel(v, '0')).toEqual({ issuer: 'Service', account: 'prod / admin' });
  expect(defaultLabel(sample(1), '0')).toEqual({ issuer: 'Service', account: 'admin' });
  expect(defaultLabel(sample(0), '0')).toEqual({ issuer: '', account: 'admin' });
  Object.assign(v.nodes['0']!, { issuer: ' AWS ', account: ' ops ' });
  expect(defaultLabel(v, '0')).toEqual({ issuer: 'AWS', account: 'ops' });
  expect(envNameFor(v, '0')).toBe('prod');
  expect(envNameFor(sample(1), '0')).toBe('');
  expect(applyEnvPrefix('admin', 'prod')).toBe('prod / admin');
  expect(applyEnvPrefix('prod / admin', 'prod')).toBe('prod / admin');
  expect(isNonStandard(otp)).toBe(false);
  for (const patch of [{ algorithm: 'SHA256' } as const, { digits: 8 } as const, { period: 60 }])
    expect(isNonStandard({ ...otp, ...patch })).toBe(true);
  expect(pngFilename({ issuer: '', account: 'a :/\n' })).toBe('totp-tree-qr-a____.png');
  expect(pngFilename({ issuer: 'a', account: 'b'.repeat(110) })).toBe(
    'totp-tree-qr-a-' + 'b'.repeat(81) + '.png',
  );
});
test('URI の形式', () => {
  expect(buildOtpauth(otp, { issuer: 'ACME Co', account: 'john@example.com' })).toBe(
    'otpauth://totp/ACME%20Co:john%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30',
  );
  expect(buildOtpauth(otp, { issuer: '', account: 'john' })).toBe(
    'otpauth://totp/john?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30',
  );
  expect(buildOtpauth({ ...otp, algorithm: 'SHA256', digits: 8, period: 60 })).toContain(
    'algorithm=SHA256&digits=8&period=60',
  );
});
const v = value(trash(sample(2, 2), ['1']));
test('深さ優先、ゴミ箱除外、一括取り込み', () => {
  const other = { ...otp, secret: 'MZXW6YTBOI', period: 60 };
  const data = value(addEntry(v, 'root', { name: 'last', otp: other }));
  expect(collectExportTargets(data, 'root').map((e) => e.name)).toEqual(['admin', 'last']);
  const list = buildUriList(data);
  expect(list).toMatch(/^[^\r\n]+\n[^\r\n]+\n$/);
  const result = parseBulkText(list, createEmptyVault());
  expect(result.counts.ready).toBe(2);
  expect(result.rows.map((row) => ('otp' in row ? row.otp : null))).toEqual([otp, other]);
});
const options = { folderName: '復元 2026-12-11', newId: () => crypto.randomUUID(), now: 123 };
test('同じボールトを追加、ゴミ箱除外、深さ超過拒否', () => {
  const before = structuredClone(v);
  const merged = value(mergeBackupAsFolder(v, v, options));
  const root = merged.nodes.root as FolderNode;
  expect(root.children).toEqual(['Service', expect.any(String)]);
  let id = root.children[1]!;
  for (const name of [options.folderName, 'Service', 'prod', 'admin']) {
    expect(v.nodes[id]).toBeUndefined();
    const n = merged.nodes[id] as FolderNode;
    expect(n.name).toBe(name);
    if (name === 'prod') expect(n.envTag).toBe('prod');
    if (n.kind === 'folder') {
      expect(n.children).toHaveLength(1);
      id = n.children[0]!;
    }
  }
  for (const [key, node] of Object.entries(v.nodes))
    if (key !== 'root') expect(merged.nodes[key]).toEqual(node);
  expect(mergeBackupAsFolder(v, sample(3), options)).toEqual({
    ok: false,
    error: 'DEPTH_EXCEEDED',
  });
  expect(v).toEqual(before);
});
test('合成後の不変条件', () => {
  const vault = fc.tuple(fc.integer({ min: 0, max: 2 }), fc.nat(8)).map(([d, n]) => sample(d, n));
  fc.assert(
    fc.property(vault, vault, (a, b) =>
      assertInvariants(value(mergeBackupAsFolder(a, b, options))),
    ),
  );
});

test('parseVault は既知フィールドだけで組み立て直し、未知フィールドを混入させない', () => {
  const raw = structuredClone(sample(1, 1)) as unknown as Record<string, unknown>;
  raw.extraTop = 'leak';
  const nodes = raw.nodes as Record<string, Record<string, unknown>>;
  nodes.Service!.extraFolder = 'leak';
  nodes['0']!.extraEntry = 'leak';
  (nodes['0']!.otp as Record<string, unknown>).extraOtp = 'leak';

  const parsed = parseVault(raw);
  expect(parsed).not.toBeNull();
  expect('extraTop' in (parsed as unknown as Record<string, unknown>)).toBe(false);
  expect('extraFolder' in (parsed!.nodes.Service as unknown as Record<string, unknown>)).toBe(
    false,
  );
  expect('extraEntry' in (parsed!.nodes['0'] as unknown as Record<string, unknown>)).toBe(false);
  const entryNode = parsed!.nodes['0'];
  expect(entryNode?.kind).toBe('entry');
  expect('extraOtp' in (entryNode as unknown as { otp: Record<string, unknown> }).otp).toBe(false);

  const merged = value(mergeBackupAsFolder(createEmptyVault(), parsed!, options));
  expect(JSON.stringify(merged)).not.toContain('extra');
});
