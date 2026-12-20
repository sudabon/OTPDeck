import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  buildBulkImportOp,
  formatLocalDate,
  parseBulkText,
  selectBulkTargetRows,
} from '../../../src/core/bulkImport';
import {
  addEntry,
  assertInvariants,
  countEntries,
  createEmptyVault,
  createFolder,
  trash,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeCtx() {
  let seq = 0;
  return { now: 1_700_000_000_000, genId: () => `b-${++seq}` };
}

describe('formatLocalDate', () => {
  test('ローカル日付を YYYY-MM-DD で返す', () => {
    expect(formatLocalDate(new Date(2026, 11, 11))).toBe('2026-12-11');
    expect(formatLocalDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('parseBulkText', () => {
  test('BOM・CRLF・空行・正常行・重複行（既存・入力内）・エラー行を正しく解析し、表示項目にシークレットを含めない', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx);
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        {
          name: 'existing',
          otp: { secret: 'GEZDGNBVGY3TQOJQ', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );
    // ゴミ箱のエントリは重複対象外
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        {
          name: 'trashed',
          otp: { secret: 'KRSXG5CTMVRXEZLU', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );
    const trashedId = (v.nodes[ROOT_ID] as FolderNode).children[1]!;
    v = unwrap(trash(v, [trashedId], ctx));

    const text =
      '\uFEFF' +
      [
        'otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME',
        '',
        'otpauth://hotp/x?secret=MFRGGZDFMZTWQ2LK&counter=0',
        'hello world',
        'otpauth://totp/Existing:u?secret=gezd-gnbv-gy3t-qojq',
        'otpauth://totp/ACME:dup?secret=JBSWY3DPEHPK3PXP&issuer=ACME',
        'otpauth://totp/FromTrash:u?secret=KRSXG5CTMVRXEZLU&issuer=FromTrash',
      ].join('\r\n');

    const result = parseBulkText(text, v);
    expect(result.counts).toEqual({ ready: 2, duplicate: 2, error: 2, total: 6 });

    expect(
      result.rows.map((r) => ({
        line: r.line,
        status: r.status,
        issuer: r.issuer,
        account: r.account,
      })),
    ).toEqual([
      { line: 1, status: 'ready', issuer: 'ACME', account: 'john' },
      { line: 3, status: 'error', issuer: '', account: '' },
      { line: 4, status: 'error', issuer: '', account: '' },
      { line: 5, status: 'duplicate', issuer: 'Existing', account: 'u' },
      { line: 6, status: 'duplicate', issuer: 'ACME', account: 'dup' },
      { line: 7, status: 'ready', issuer: 'FromTrash', account: 'u' },
    ]);

    expect(result.rows[1]?.status === 'error' && result.rows[1].reasonCode).toBe(
      'HOTP_UNSUPPORTED',
    );
    expect(result.rows[2]?.status === 'error' && result.rows[2].reasonCode).toBe('NOT_OTPAUTH');

    // 表示項目にシークレットや URI が含まれないこと
    const secrets = [
      'JBSWY3DPEHPK3PXP',
      'MFRGGZDFMZTWQ2LK',
      'GEZDGNBVGY3TQOJQ',
      'KRSXG5CTMVRXEZLU',
      'otpauth://',
      'hello world',
    ];
    for (const row of result.rows) {
      const displayFields = [
        row.issuer,
        row.account,
        row.status === 'error' ? row.reasonCode : '',
      ].join(' ');
      for (const secret of secrets) {
        expect(displayFields).not.toContain(secret);
      }
    }
  });
});

describe('buildBulkImportOp', () => {
  test('issuer ごとのフォルダをオフにすると「インポート YYYY-MM-DD」に入り、同日2回目は再利用される', () => {
    const ctx = makeCtx();
    const v0 = createEmptyVault(ctx);
    const text1 = [
      'otpauth://totp/A:u1?secret=JBSWY3DPEHPK3PXP&issuer=A',
      'otpauth://totp/B:u2?secret=GEZDGNBVGY3TQOJQ&issuer=B',
      'otpauth://totp/C:u3?secret=MFRGGZDFMZTWQ2LK&issuer=C',
    ].join('\n');

    const parsed1 = parseBulkText(text1, v0);
    const v1 = unwrap(
      buildBulkImportOp(
        parsed1.rows,
        { perIssuerFolders: false, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(v0),
    );
    assertInvariants(v1);

    const root1 = v1.nodes[ROOT_ID] as FolderNode;
    expect(root1.children.length).toBe(1);
    const importFolder = v1.nodes[root1.children[0]!] as FolderNode;
    expect(importFolder.name).toBe('インポート 2026-12-11');
    expect(importFolder.children.map((id) => v1.nodes[id]?.name)).toEqual(['u1', 'u2', 'u3']);

    // 同じ日に2回目の取り込み
    const parsed2 = parseBulkText('otpauth://totp/D:u4?secret=KRSXG5CTMVRXEZLU&issuer=D', v1);
    const v2 = unwrap(
      buildBulkImportOp(
        parsed2.rows,
        { perIssuerFolders: false, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(v1),
    );
    assertInvariants(v2);

    const root2 = v2.nodes[ROOT_ID] as FolderNode;
    expect(root2.children.length).toBe(1);
    expect(
      (v2.nodes[importFolder.id] as FolderNode).children.map((id) => v2.nodes[id]?.name),
    ).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  test('issuer ごとのサービスフォルダ: 既存に正規化一致、新規は出現順、issuer なしはインポートフォルダ、0件なら作らない', () => {
    const ctx = makeCtx();
    let v0 = createEmptyVault(ctx);
    v0 = unwrap(createFolder(v0, ROOT_ID, 'GitHub', undefined, undefined, ctx));
    const githubId = (v0.nodes[ROOT_ID] as FolderNode).children[0]!;

    // issuer なしを含まない場合はインポートフォルダを作らない
    const textOnlyWithIssuer = [
      'otpauth://totp/git%20hub:alice?secret=JBSWY3DPEHPK3PXP&issuer=git%20hub',
      'otpauth://totp/ACME:first?secret=GEZDGNBVGY3TQOJQ&issuer=ACME',
      'otpauth://totp/ACME:second?secret=MFRGGZDFMZTWQ2LK&issuer=acme',
    ].join('\n');

    const parsed1 = parseBulkText(textOnlyWithIssuer, v0);
    const v1 = unwrap(
      buildBulkImportOp(
        parsed1.rows,
        { perIssuerFolders: true, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(v0),
    );
    assertInvariants(v1);

    const root1 = v1.nodes[ROOT_ID] as FolderNode;
    expect(root1.children.map((id) => v1.nodes[id]?.name)).toEqual(['GitHub', 'ACME']);
    expect((v1.nodes[githubId] as FolderNode).children.map((id) => v1.nodes[id]?.name)).toEqual([
      'alice',
    ]);
    const acmeFolder = v1.nodes[root1.children[1]!] as FolderNode;
    expect(acmeFolder.children.map((id) => v1.nodes[id]?.name)).toEqual(['first', 'second']);

    // issuer なし・account なし・パラメータ付き・重複
    const text2 = [
      'otpauth://totp/x?secret=KRSXG5CTMVRXEZLU&algorithm=sha256&digits=8&period=60',
      'otpauth://totp/?secret=NB2HI4DTHIXS653XO4',
      'otpauth://totp/OnlyIssuer:?secret=ONSWG4TFOQQG64RA&issuer=OnlyIssuer',
      'otpauth://totp/ACME:dup?secret=GEZDGNBVGY3TQOJQ&issuer=ACME',
    ].join('\n');

    const parsed2 = parseBulkText(text2, v1);
    const v2 = unwrap(
      buildBulkImportOp(
        parsed2.rows,
        { perIssuerFolders: true, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(v1),
    );
    assertInvariants(v2);

    const root2 = v2.nodes[ROOT_ID] as FolderNode;
    expect(root2.children.map((id) => v2.nodes[id]?.name)).toEqual([
      'GitHub',
      'ACME',
      'インポート 2026-12-11',
      'OnlyIssuer',
    ]);

    const impFolder = v2.nodes[root2.children[2]!] as FolderNode;
    const paramEntry = v2.nodes[impFolder.children[0]!] as EntryNode;
    expect(paramEntry.name).toBe('x');
    expect(paramEntry.otp).toEqual({
      secret: 'KRSXG5CTMVRXEZLU',
      algorithm: 'SHA256',
      digits: 8,
      period: 60,
    });
    const untitledEntry = v2.nodes[impFolder.children[1]!] as EntryNode;
    expect(untitledEntry.name).toBe('無題');

    const onlyIssuerFolder = v2.nodes[root2.children[3]!] as FolderNode;
    expect(v2.nodes[onlyIssuerFolder.children[0]!]?.name).toBe('OnlyIssuer');

    // 重複も取り込む ON
    const v3 = unwrap(
      buildBulkImportOp(
        parsed2.rows,
        { perIssuerFolders: true, includeDuplicates: true, today: '2026-12-11' },
        ctx,
      )(v1),
    );
    assertInvariants(v3);
    expect(countEntries(v3, ROOT_ID)).toBe(countEntries(v1, ROOT_ID) + 4);
  });

  test('読み込み後に追加された既存シークレットは保存時に重複としてスキップされる（includeDuplicates: false）', () => {
    const ctx = makeCtx();
    const v0 = createEmptyVault(ctx);
    const text = [
      'otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME',
      'otpauth://totp/GitHub:bob?secret=GEZDGNBVGY3TQOJQ&issuer=GitHub',
    ].join('\n');
    const parsed = parseBulkText(text, v0);
    expect(parsed.counts.ready).toBe(2);

    // 読み込み〜保存の間に別経路で JBSWY3DPEHPK3PXP が追加された
    const vConcurrent = unwrap(
      addEntry(
        v0,
        ROOT_ID,
        {
          name: 'concurrent',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );

    const vAfter = unwrap(
      buildBulkImportOp(
        parsed.rows,
        { perIssuerFolders: true, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(vConcurrent),
    );
    assertInvariants(vAfter);
    // concurrent + GitHub:bob の 2 件のみ（ACME は作成されず二重登録もされない）
    expect(countEntries(vAfter, ROOT_ID)).toBe(2);
    const rootChildren = (vAfter.nodes[ROOT_ID] as FolderNode).children.map(
      (id) => vAfter.nodes[id]?.name,
    );
    expect(rootChildren).toEqual(['concurrent', 'GitHub']);

    // includeDuplicates: true なら両方取り込む
    const vWithDup = unwrap(
      buildBulkImportOp(
        parsed.rows,
        { perIssuerFolders: true, includeDuplicates: true, today: '2026-12-11' },
        ctx,
      )(vConcurrent),
    );
    assertInvariants(vWithDup);
    expect(countEntries(vWithDup, ROOT_ID)).toBe(3);
  });

  test('3.8 Authenticator 拡張のバックアップフィクスチャ（CRLF・パラメータ付き）を全件取り込める', () => {
    const fixturePath = resolve(process.cwd(), 'tests/fixtures/otpauth/authenticator-backup.txt');
    const raw = readFileSync(fixturePath, 'utf8');
    expect(raw).toContain('\r\n');

    const ctx = makeCtx();
    const v0 = createEmptyVault(ctx);
    const parsed = parseBulkText(raw, v0);
    expect(parsed.counts.error).toBe(0);
    expect(parsed.counts.duplicate).toBe(0);
    expect(parsed.counts.ready).toBe(5);

    const v1 = unwrap(
      buildBulkImportOp(
        parsed.rows,
        { perIssuerFolders: true, includeDuplicates: false, today: '2026-12-11' },
        ctx,
      )(v0),
    );
    assertInvariants(v1);
    expect(countEntries(v1, ROOT_ID)).toBe(5);
  });

  test('fast-check: ランダムな行の組み合わせに対して不変条件と件数一致が保たれる', () => {
    const secrets = [
      'JBSWY3DPEHPK3PXP',
      'GEZDGNBVGY3TQOJQ',
      'MFRGGZDFMZTWQ2LK',
      'KRSXG5CTMVRXEZLU',
      'NB2HI4DTHIXS653XO4',
      'ONSWG4TFOQQG64RA',
    ];
    const lineArb = fc.oneof(
      fc.record({
        kind: fc.constant('totp' as const),
        issuer: fc.constantFrom('', 'GitHub', 'github', 'ACME', 'AWS'),
        account: fc.constantFrom('', 'alice', 'bob', 'admin'),
        secret: fc.constantFrom(...secrets),
        digits: fc.constantFrom(6, 7, 8),
        period: fc.constantFrom(15, 30, 60),
      }),
      fc.constant({ kind: 'hotp' as const }),
      fc.constant({ kind: 'garbage' as const }),
      fc.constant({ kind: 'blank' as const }),
    );

    fc.assert(
      fc.property(
        fc.array(lineArb, { maxLength: 20 }),
        fc.boolean(),
        fc.boolean(),
        (items, perIssuerFolders, includeDuplicates) => {
          const text = items
            .map((item) => {
              if (item.kind === 'blank') return '';
              if (item.kind === 'garbage') return 'not a uri';
              if (item.kind === 'hotp') {
                return `otpauth://hotp/x?secret=${secrets[0]}&counter=1`;
              }
              const label = item.issuer
                ? `${encodeURIComponent(item.issuer)}:${encodeURIComponent(item.account)}`
                : encodeURIComponent(item.account);
              const q = [`secret=${item.secret}`, `digits=${item.digits}`, `period=${item.period}`];
              if (item.issuer) q.push(`issuer=${encodeURIComponent(item.issuer)}`);
              return `otpauth://totp/${label}?${q.join('&')}`;
            })
            .join('\n');

          const ctx = makeCtx();
          const v0 = createEmptyVault(ctx);
          const parsed = parseBulkText(text, v0);
          const expectedCount = selectBulkTargetRows(parsed.rows, includeDuplicates).length;
          const res = buildBulkImportOp(
            parsed.rows,
            { perIssuerFolders, includeDuplicates, today: '2026-12-11' },
            ctx,
          )(v0);

          expect(res.ok).toBe(true);
          if (!res.ok) return;
          assertInvariants(res.value);
          expect(countEntries(res.value, ROOT_ID)).toBe(expectedCount);
        },
      ),
      { numRuns: 60 },
    );
  });
});
