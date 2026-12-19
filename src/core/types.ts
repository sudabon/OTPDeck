export type NodeId = string;
export const ROOT_ID: NodeId = 'root';
export const MAX_FOLDER_DEPTH = 3;

export const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'] as const;
export type Algorithm = (typeof ALGORITHMS)[number];
export const ENV_TAGS = ['prod', 'stg', 'dev', 'other'] as const;
export type EnvTag = (typeof ENV_TAGS)[number];

export interface OtpParams {
  secret: string;
  algorithm: Algorithm;
  digits: 6 | 7 | 8;
  period: number;
}

export interface BaseNode {
  id: NodeId;
  parentId: NodeId | null;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  deletedFrom?: NodeId;
}

export interface FolderNode extends BaseNode {
  kind: 'folder';
  children: NodeId[];
  envTag?: EnvTag;
}

export interface EntryNode extends BaseNode {
  kind: 'entry';
  otp: OtpParams;
  issuer?: string;
  account?: string;
  note?: string;
  sourceOrigin?: string;
  lastUsedAt?: number;
}

export type TreeNode = FolderNode | EntryNode;

export interface Vault {
  schemaVersion: 1;
  nodes: Record<NodeId, TreeNode>;
}

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export type TreeErrorCode =
  'NOT_FOUND' | 'DEPTH_EXCEEDED' | 'CYCLE' | 'INVALID_TARGET' | 'NOT_SAME_PARENT';

export interface TreeError {
  code: TreeErrorCode;
  nodeId?: NodeId;
}

export type ParseErrorCode =
  | 'NOT_OTPAUTH'
  | 'UNSUPPORTED_TYPE'
  | 'INVALID_LABEL'
  | 'MISSING_SECRET'
  | 'INVALID_SECRET'
  | 'INVALID_ALGORITHM'
  | 'INVALID_DIGITS'
  | 'INVALID_PERIOD';

export interface ParseError {
  code: ParseErrorCode;
}

export type Base32ErrorCode = 'INVALID_CHAR' | 'INVALID_LENGTH' | 'NONZERO_TRAILING_BITS';

export interface Base32Error {
  code: Base32ErrorCode;
}

export type KeyCache = WeakMap<OtpParams, Promise<CryptoKey>>;
