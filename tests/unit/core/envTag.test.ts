import { describe, expect, test } from 'vitest';
import { effectiveEnvTag, suggestEnvTag } from '../../../src/core/envTag';
import {
  addEntry,
  createEmptyVault,
  createFolder,
  dissolveFolder,
  move,
  type TreeContext,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type EnvTag,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

function makeSeqCtx(): () => TreeContext {
  let id = 1;
  let now = 1000;
  return () => ({ now: now++, genId: () => `n${id++}` });
}

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Unexpected error: ${res.error.code}`);
  return res.value;
}

describe('effectiveEnvTag', () => {
  test('祖先継承・より近い祖先の優先・フォルダ自身・タグなし・移動・フォルダ解除後の継承', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());

    // n1: サービスA (no tag) -> n2: prod (prod) -> n3: admin
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx()));
    v = unwrap(createFolder(v, 'n1', 'prod', undefined, 'prod', ctx()));
    v = unwrap(addEntry(v, 'n2', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()));

    // n4: A (prod) -> n5: B (stg) -> n6: e
    v = unwrap(createFolder(v, ROOT_ID, 'A', undefined, 'prod', ctx()));
    v = unwrap(createFolder(v, 'n4', 'B', undefined, 'stg', ctx()));
    v = unwrap(addEntry(v, 'n5', { name: 'e', otp: SAMPLE_OTP }, undefined, ctx()));

    // n7: devFolder (dev)
    v = unwrap(createFolder(v, ROOT_ID, 'devFolder', undefined, 'dev', ctx()));

    // n8: plainEntry (no tagged ancestors)
    v = unwrap(addEntry(v, ROOT_ID, { name: 'plain', otp: SAMPLE_OTP }, undefined, ctx()));

    // Nearest ancestor tag inherited
    expect(effectiveEnvTag(v, 'n3')).toBe('prod');
    // Closer ancestor wins
    expect(effectiveEnvTag(v, 'n6')).toBe('stg');
    // Folder's own tag
    expect(effectiveEnvTag(v, 'n7')).toBe('dev');
    // No tag
    expect(effectiveEnvTag(v, 'n8')).toBeUndefined();
    expect(effectiveEnvTag(v, ROOT_ID)).toBeUndefined();

    // Moving entry from prod folder (n2) to stg folder (n5) changes effective tag to stg
    v = unwrap(move(v, ['n3'], 'n5', undefined, ctx()));
    expect(effectiveEnvTag(v, 'n3')).toBe('stg');

    // Dissolving stg folder (n5) under prod folder (n4) makes children inherit prod
    v = unwrap(dissolveFolder(v, 'n5', ctx()));
    expect(effectiveEnvTag(v, 'n6')).toBe('prod');
    expect(effectiveEnvTag(v, 'n3')).toBe('prod');
  });
});

describe('suggestEnvTag', () => {
  test.each<[name: string, expected: EnvTag | undefined]>([
    ['Production', 'prod'],
    ['PRD', 'prod'],
    ['api-prod', 'prod'],
    ['本番環境', 'prod'],
    ['Staging', 'stg'],
    ['stage', 'stg'],
    ['stage.example.com', 'stg'],
    ['UAT', 'stg'],
    ['検証', 'stg'],
    ['local', 'dev'],
    ['sandbox_01', 'dev'],
    ['開発用', 'dev'],
    ['backstage', undefined],
    ['device', undefined],
    ['products', undefined],
    ['latest', undefined],
    ['admin', undefined],
    ['prod-stg', 'prod'],
    ['other', undefined],
  ])('suggestEnvTag(%s) -> %s', (name, expected) => {
    const result = suggestEnvTag(name);
    expect(result).toBe(expected);
    expect(result).not.toBe('other');
  });
});
