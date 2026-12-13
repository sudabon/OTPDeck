import { addEntry, createEmptyVault, createFolder } from '../../src/core/tree';
import { ROOT_ID, type EnvTag, type NodeId, type Vault } from '../../src/core/types';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const SCALE_SERVICES = [
  'サービスA',
  'サービスB',
  'サービスC',
  'サービスD',
  'サービスE',
] as const;

export const SCALE_ENVS: ReadonlyArray<{ name: string; envTag: EnvTag }> = [
  { name: 'prod', envTag: 'prod' },
  { name: 'stg', envTag: 'stg' },
  { name: 'dev', envTag: 'dev' },
  { name: 'qa', envTag: 'stg' },
  { name: 'local', envTag: 'dev' },
];

export const SCALE_ROLES = ['admin', 'developer', 'operator', 'readonly', 'billing'] as const;

export const KNOWN_TEST_SECRET = 'JBSWY3DPEHPK3PXP';

export function generateBase32Secret(deterministicIndex?: number): string {
  if (deterministicIndex !== undefined) {
    let seed = (deterministicIndex + 1) * 2654435761;
    let secret = '';
    for (let i = 0; i < 32; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      secret += BASE32_ALPHABET[seed & 31];
    }
    return secret;
  }
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let secret = '';
  for (const byte of bytes) {
    secret += BASE32_ALPHABET[byte & 31];
  }
  return secret;
}

export interface ScaleVaultOptions {
  baseVault?: Vault;
  knownSecret?: string;
  now?: number;
  deterministic?: boolean;
}

export function populateScaleVault(options: ScaleVaultOptions = {}): Vault {
  const now = options.now ?? 1_700_000_000_000;
  let seq = 0;
  const genId = options.deterministic ? () => `scale-${++seq}` : undefined;
  const ctx = { now, genId };

  let vault = options.baseVault ?? createEmptyVault(ctx);
  let entryIndex = 0;

  for (let serviceIndex = 0; serviceIndex < SCALE_SERVICES.length; serviceIndex++) {
    const serviceName = SCALE_SERVICES[serviceIndex]!;
    const serviceResult = createFolder(vault, ROOT_ID, serviceName, undefined, undefined, ctx);
    if (!serviceResult.ok) throw new Error(`Failed to create service folder: ${serviceName}`);
    vault = serviceResult.value;
    const rootChildren = (vault.nodes[ROOT_ID] as { children: NodeId[] }).children;
    const serviceId = rootChildren[rootChildren.length - 1]!;

    for (const env of SCALE_ENVS) {
      const envResult = createFolder(vault, serviceId, env.name, undefined, env.envTag, ctx);
      if (!envResult.ok) throw new Error(`Failed to create env folder: ${env.name}`);
      vault = envResult.value;
      const serviceChildren = (vault.nodes[serviceId] as { children: NodeId[] }).children;
      const envId = serviceChildren[serviceChildren.length - 1]!;

      for (const role of SCALE_ROLES) {
        const secret = generateBase32Secret(options.deterministic ? entryIndex : undefined);
        entryIndex++;
        const entryResult = addEntry(
          vault,
          envId,
          {
            name: role,
            account: `${role}@svc${serviceIndex + 1}.${env.name}.io`,
            issuer: serviceName,
            otp: {
              secret,
              algorithm: 'SHA1',
              digits: 6,
              period: 30,
            },
          },
          undefined,
          ctx,
        );
        if (!entryResult.ok) throw new Error(`Failed to create entry: ${role}`);
        vault = entryResult.value;
      }
    }
  }

  if (options.knownSecret) {
    const knownResult = addEntry(
      vault,
      ROOT_ID,
      {
        name: '検証用エントリ',
        account: 'verify@example.com',
        issuer: 'TOTP Tree Verify',
        otp: {
          secret: options.knownSecret,
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
        },
      },
      undefined,
      ctx,
    );
    if (!knownResult.ok) throw new Error('Failed to create known secret entry');
    vault = knownResult.value;
  }

  return vault;
}

export function createScaleVault(options: Omit<ScaleVaultOptions, 'baseVault'> = {}): Vault {
  return populateScaleVault({ deterministic: true, ...options });
}

export interface SmallVaultFixture {
  vault: Vault;
  ids: {
    serviceA: NodeId;
    prod: NodeId;
    stg: NodeId;
    serviceB: NodeId;
    dev: NodeId;
    prodAdmin: NodeId;
    stgAdmin: NodeId;
    devViewer: NodeId;
    personal: NodeId;
    minimal: NodeId;
  };
}

export function createSmallVault(now = 1_700_000_000_000): SmallVaultFixture {
  let seq = 0;
  const ctx = { now, genId: () => `small-${++seq}` };

  const unwrap = (res: ReturnType<typeof createFolder>) => {
    if (!res.ok) throw new Error(`Fixture tree op failed: ${res.error.code}`);
    return res.value;
  };
  const lastChild = (v: Vault, parentId: NodeId): NodeId => {
    const folder = v.nodes[parentId];
    if (!folder || folder.kind !== 'folder') throw new Error('Not a folder');
    return folder.children[folder.children.length - 1]!;
  };

  let v = createEmptyVault(ctx);

  v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx));
  const serviceA = lastChild(v, ROOT_ID);

  v = unwrap(createFolder(v, serviceA, 'prod', undefined, 'prod', ctx));
  const prod = lastChild(v, serviceA);

  v = unwrap(createFolder(v, serviceA, 'stg', undefined, 'stg', ctx));
  const stg = lastChild(v, serviceA);

  v = unwrap(
    addEntry(
      v,
      prod,
      {
        name: 'admin',
        account: 'admin@example.com',
        issuer: 'ACME',
        otp: { secret: KNOWN_TEST_SECRET, algorithm: 'SHA1', digits: 6, period: 30 },
      },
      undefined,
      ctx,
    ),
  );
  const prodAdmin = lastChild(v, prod);

  v = unwrap(
    addEntry(
      v,
      stg,
      {
        name: 'admin',
        account: 'stg-admin@example.com',
        issuer: 'ACME',
        otp: { secret: generateBase32Secret(101), algorithm: 'SHA1', digits: 6, period: 30 },
      },
      undefined,
      ctx,
    ),
  );
  const stgAdmin = lastChild(v, stg);

  v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx));
  const serviceB = lastChild(v, ROOT_ID);

  v = unwrap(createFolder(v, serviceB, 'dev', undefined, 'dev', ctx));
  const dev = lastChild(v, serviceB);

  v = unwrap(
    addEntry(
      v,
      dev,
      {
        name: 'viewer',
        account: 'viewer@dev.example.com',
        issuer: 'Beta',
        otp: { secret: generateBase32Secret(102), algorithm: 'SHA1', digits: 8, period: 60 },
      },
      undefined,
      ctx,
    ),
  );
  const devViewer = lastChild(v, dev);

  v = unwrap(
    addEntry(
      v,
      ROOT_ID,
      {
        name: 'personal',
        account: 'me@example.com',
        issuer: 'Personal',
        otp: { secret: generateBase32Secret(103), algorithm: 'SHA1', digits: 6, period: 30 },
      },
      undefined,
      ctx,
    ),
  );
  const personal = lastChild(v, ROOT_ID);

  v = unwrap(
    addEntry(
      v,
      ROOT_ID,
      {
        name: 'minimal',
        otp: { secret: generateBase32Secret(104), algorithm: 'SHA1', digits: 7, period: 30 },
      },
      undefined,
      ctx,
    ),
  );
  const minimal = lastChild(v, ROOT_ID);

  return {
    vault: v,
    ids: {
      serviceA,
      prod,
      stg,
      serviceB,
      dev,
      prodAdmin,
      stgAdmin,
      devViewer,
      personal,
      minimal,
    },
  };
}
