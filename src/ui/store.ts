import { clearDownloads } from './download';
import { createPrintJobs } from './printJobs';
import type { PrintJobResponse } from '../messaging/types';
import type { ExportLabel } from '../core/exportLabel';
import { createStore } from 'zustand/vanilla';
import type { BulkParseResult } from '../core/bulkImport';
import { normalizeSearchQuery, search } from '../core/search';
import { isOnTree, updateEntry } from '../core/tree';
import {
  ROOT_ID,
  type EnvTag,
  type EntryNode,
  type NodeId,
  type OtpParams,
  type TreeNode,
  type Vault,
} from '../core/types';
import { DEFAULT_KDF_ITERATIONS } from '../crypto/kdf';
import {
  CorruptedVaultError,
  KdfLimitError,
  UnsupportedFormatError,
  VaultDataError,
  WrongPasswordError,
  decryptVaultData,
  importDek,
  unlockVaultBlob,
  verifyVaultPassword,
} from '../crypto/vaultCrypto';
import { logger } from '../logging/logger';
import {
  assertNever,
  broadcast,
  isFromExtensionPage,
  isFromOffscreen,
  isMsg,
  isOwnSender,
} from '../messaging/types';
import { withWebLock, type StorageArea, type StorageListener } from '../storage/adapter';
import { lockVault, resumeSession, saveSession } from '../storage/session';
import {
  DEFAULT_SETTINGS,
  NO_INVALID_SETTINGS,
  getCopySettings,
  getSettings,
  readSettings,
  updateSettings,
  type InvalidSettings,
  type Settings,
} from '../storage/settings';
import {
  AlreadyExistsError,
  createVaultRepo,
  InvalidVaultMutationError,
  LockedError,
  VAULT_LOCK,
  type RepoOptions,
} from '../storage/vaultRepo';
import { createClockStore, type ClockStore } from './clock';
import { createCodeCache, type CodeCache } from './codeCache';
import type { EditKind } from './edit/messages';
import { DISCARDED_IMPORT_MESSAGE } from './importMessages';

export const MAX_RECENT_ENTRIES = 5;
export const LAST_USED_DEBOUNCE_MS = 5000;
export const DEFAULT_TOAST_DURATION_MS = 2000;
export const DEFAULT_HIGHLIGHT_DURATION_MS = 2000;
export const QR_TOAST_DURATION_MS = 5000;
export const LOCK_FAILED_MESSAGE = 'ロックに失敗しました。もう一度お試しください';
const SESSION_KEY_REMAINING_WARNING =
  'セッションに鍵が残っている可能性があります。ブラウザを終了してください。';

export interface ImportRequest {
  otp: OtpParams;
  issuer?: string;
  account?: string;
  openedAt: NodeId;
  source?: { origin: string; host: string };
}

export type ActiveImportScreen = 'none' | 'manual' | 'bulk';

export type ToastTone = EnvTag | 'default' | 'error';

export interface ToastAction {
  label: string;
  onAction: () => unknown;
}

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
  action?: ToastAction;
}

export interface ShowToastOptions {
  message: string;
  tone?: ToastTone;
  durationMs?: number;
  action?: ToastAction;
}

export interface OverlayEntry {
  id: string;
  onClose?: () => boolean | void;
}

export interface UndoSnapshot {
  kind: EditKind;
  before: Vault;
  after: Vault;
}

export interface EditSlice {
  editMode: boolean;
  selection: Set<NodeId>;
  anchorId: NodeId | null;
  renaming: NodeId | null;
  creatingFolder: boolean;
  undo: UndoSnapshot | null;
}

export function createInitialEditSlice(): EditSlice {
  return {
    editMode: false,
    selection: new Set<NodeId>(),
    anchorId: null,
    renaming: null,
    creatingFolder: false,
    undo: null,
  };
}

export interface QrExportState {
  mode: 'single' | 'sequence';
  targets: string[];
  index: number;
  labelOverrides: Record<string, ExportLabel>;
  envPrefix: boolean;
  deadline: number;
}
export interface BrowseState {
  qrExport: QrExportState | null;
  backupOpen: boolean;
  settingsPage: 'settings' | 'password' | null;

  currentFolderId: NodeId;
  folderTrail: NodeId[];
  searchQuery: string;
  searchOrder: NodeId[];
  recentSnapshot: NodeId[];
  toast: ToastState | null;
  overlayStack: OverlayEntry[];
  pendingLastUsed: Map<NodeId, number>;
  activeImportScreen: ActiveImportScreen;
  hasImportDraft: boolean;
  manualOpenedAt: NodeId;
  pendingImport: ImportRequest | null;
  pendingImportSeq: number;
  bulkImportResult: BulkParseResult | null;
  highlightedId: NodeId | null;
  trashOpen: boolean;
  edit: EditSlice;
  openFolder: (folderId: NodeId, vault?: Vault | null) => void;
  goUp: (vault: Vault | null) => NodeId | null;
  navigateTo: (folderId: NodeId, vault?: Vault | null) => void;
  setSearchQuery: (query: string, vault?: Vault | null) => void;
  refreshRecentSnapshot: (vault: Vault | null) => void;
  reconcileVault: (vault: Vault | null) => void;
  showToast: (options: ShowToastOptions) => number;
  dismissToast: (id?: number) => void;
  pushOverlay: (entry: OverlayEntry) => void;
  removeOverlay: (id: string) => void;
  closeTopOverlay: () => boolean;
  recordLastUsed: (entryId: NodeId, timestamp: number) => void;
  clearCommittedLastUsed: (flushed: ReadonlyMap<NodeId, number>) => void;
  openManualImport: (openedAt?: NodeId) => void;
  closeManualImport: () => void;
  openBulkImport: (initialResult?: BulkParseResult | null) => void;
  setBulkImportResult: (result: BulkParseResult | null) => void;
  closeBulkImport: () => void;
  startImport: (request: ImportRequest) => void;
  clearPendingImport: () => void;
  highlightEntry: (entryId: NodeId, durationMs?: number) => void;
  clearHighlight: () => void;
  openTrash: () => void;
  closeTrash: () => void;
  setEditMode: (enabled: boolean) => void;
  toggleEditMode: () => void;
  toggleSelect: (id: NodeId) => void;
  selectRange: (targetId: NodeId, orderedIds: readonly NodeId[]) => void;
  clearSelection: () => void;
  startRenaming: (id: NodeId) => void;
  stopRenaming: () => void;
  startCreatingFolder: (vault?: Vault | null) => void;
  stopCreatingFolder: () => void;
  setUndo: (undo: UndoSnapshot | null) => void;
  clearUndo: () => void;
  resetEdit: () => void;
  reset: () => void;
}

export function buildFolderTrail(vault: Vault | null | undefined, folderId: NodeId): NodeId[] {
  if (!vault || folderId === ROOT_ID) return [ROOT_ID];
  const ids: NodeId[] = [];
  const seen = new Set<NodeId>();
  let cur: TreeNode | undefined = vault.nodes[folderId];
  while (cur) {
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    ids.push(cur.id);
    if (cur.id === ROOT_ID || cur.parentId === null) break;
    cur = vault.nodes[cur.parentId];
  }
  ids.reverse();
  if (ids[0] !== ROOT_ID) return [ROOT_ID];
  return ids;
}

export function computeRecentIds(
  vault: Vault | null | undefined,
  pendingLastUsed: ReadonlyMap<NodeId, number>,
): NodeId[] {
  if (!vault) return [];
  const items: Array<{ id: NodeId; lastUsedAt: number }> = [];
  for (const node of Object.values(vault.nodes)) {
    if (node.kind !== 'entry' || !isOnTree(vault, node.id)) continue;
    const entry: EntryNode = node;
    const pending = pendingLastUsed.get(entry.id);
    const effective =
      entry.lastUsedAt !== undefined && pending !== undefined
        ? Math.max(entry.lastUsedAt, pending)
        : (pending ?? entry.lastUsedAt);
    if (effective !== undefined) {
      items.push({ id: entry.id, lastUsedAt: effective });
    }
  }
  items.sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.id.localeCompare(b.id));
  return items.slice(0, MAX_RECENT_ENTRIES).map((item) => item.id);
}

export function resolveNearestExistingFolder(
  vault: Vault,
  currentFolderId: NodeId,
  folderTrail: readonly NodeId[],
): NodeId {
  if (currentFolderId === ROOT_ID) return ROOT_ID;
  const current = vault.nodes[currentFolderId];
  if (current && current.kind === 'folder' && isOnTree(vault, currentFolderId)) {
    return currentFolderId;
  }

  if (current) {
    const seen = new Set<NodeId>([current.id]);
    let parentId: NodeId | null | undefined = current.parentId ?? current.deletedFrom;
    while (parentId) {
      if (seen.has(parentId)) break;
      seen.add(parentId);
      const candidate: TreeNode | undefined = vault.nodes[parentId];
      if (candidate && candidate.kind === 'folder' && isOnTree(vault, parentId)) {
        return parentId;
      }
      parentId = candidate?.parentId ?? candidate?.deletedFrom;
    }
  }

  for (let i = folderTrail.length - 1; i >= 0; i--) {
    const candidateId = folderTrail[i]!;
    const candidate = vault.nodes[candidateId];
    if (candidate && candidate.kind === 'folder' && isOnTree(vault, candidateId)) {
      return candidateId;
    }
  }

  return ROOT_ID;
}

type BrowseData = {
  [
    K in keyof BrowseState as BrowseState[K] extends (...args: never[]) => unknown ? never : K
  ]: BrowseState[K];
};

export function createBrowseStore() {
  let toastSeq = 0;
  let importSeq = 0;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelHighlightTimer() {
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
  }

  const initialState = (): BrowseData => ({
    currentFolderId: ROOT_ID,
    folderTrail: [ROOT_ID],
    searchQuery: '',
    searchOrder: [],
    recentSnapshot: [],
    toast: null,
    overlayStack: [],
    pendingLastUsed: new Map<NodeId, number>(),
    activeImportScreen: 'none',
    hasImportDraft: false,
    manualOpenedAt: ROOT_ID,
    pendingImport: null,
    pendingImportSeq: importSeq,
    bulkImportResult: null,
    highlightedId: null,
    qrExport: null,
    backupOpen: false,
    settingsPage: null,
    trashOpen: false,
    edit: createInitialEditSlice(),
  });

  return createStore<BrowseState>((set, get) => ({
    ...initialState(),

    openFolder(folderId, vault) {
      const nextTrail = buildFolderTrail(vault, folderId);
      set((state) => {
        const folderChanged = folderId !== state.currentFolderId;
        const nextEdit = folderChanged
          ? {
              ...state.edit,
              selection: new Set<NodeId>(),
              anchorId: null,
              renaming: null,
              creatingFolder: false,
            }
          : state.edit;
        return {
          currentFolderId: folderId,
          folderTrail: nextTrail,
          searchQuery: '',
          searchOrder: [],
          recentSnapshot:
            folderId === ROOT_ID && vault
              ? computeRecentIds(vault, state.pendingLastUsed)
              : state.recentSnapshot,
          edit: nextEdit,
        };
      });
    },

    goUp(vault) {
      const { currentFolderId, pendingLastUsed, edit } = get();
      if (currentFolderId === ROOT_ID) return null;
      const cur = vault?.nodes[currentFolderId];
      const parentId = cur?.parentId ?? ROOT_ID;
      const nextFolderId =
        vault && isOnTree(vault, parentId) && vault.nodes[parentId]?.kind === 'folder'
          ? parentId
          : ROOT_ID;
      const nextTrail = buildFolderTrail(vault, nextFolderId);
      set({
        currentFolderId: nextFolderId,
        folderTrail: nextTrail,
        searchQuery: '',
        searchOrder: [],
        recentSnapshot:
          nextFolderId === ROOT_ID && vault
            ? computeRecentIds(vault, pendingLastUsed)
            : get().recentSnapshot,
        edit: {
          ...edit,
          selection: new Set<NodeId>(),
          anchorId: null,
          renaming: null,
          creatingFolder: false,
        },
      });
      return currentFolderId;
    },

    navigateTo(folderId, vault) {
      const nextTrail = buildFolderTrail(vault, folderId);
      set((state) => {
        const folderChanged = folderId !== state.currentFolderId;
        const nextEdit = folderChanged
          ? {
              ...state.edit,
              selection: new Set<NodeId>(),
              anchorId: null,
              renaming: null,
              creatingFolder: false,
            }
          : state.edit;
        return {
          currentFolderId: folderId,
          folderTrail: nextTrail,
          searchQuery: '',
          searchOrder: [],
          recentSnapshot:
            folderId === ROOT_ID && vault
              ? computeRecentIds(vault, state.pendingLastUsed)
              : state.recentSnapshot,
          edit: nextEdit,
        };
      });
    },

    setSearchQuery(query, vault) {
      set((state) => {
        const prevNormalized = normalizeSearchQuery(state.searchQuery);
        const nextNormalized = normalizeSearchQuery(query);
        const wasSearching = prevNormalized.length > 0;
        const isSearching = nextNormalized.length > 0;
        const shouldRefreshRecent =
          wasSearching && !isSearching && state.currentFolderId === ROOT_ID && Boolean(vault);
        const nextSearchOrder = !isSearching
          ? []
          : nextNormalized === prevNormalized
            ? state.searchOrder
            : vault
              ? search(vault, nextNormalized).map((hit) => hit.entry.id)
              : [];
        const shouldClearEdit =
          state.edit.renaming !== null ||
          (query.length > 0 &&
            (state.edit.selection.size > 0 ||
              state.edit.anchorId !== null ||
              state.edit.creatingFolder));
        return {
          searchQuery: query,
          searchOrder: nextSearchOrder,
          recentSnapshot: shouldRefreshRecent
            ? computeRecentIds(vault, state.pendingLastUsed)
            : state.recentSnapshot,
          edit: shouldClearEdit
            ? {
                ...state.edit,
                selection: new Set<NodeId>(),
                anchorId: null,
                renaming: null,
                creatingFolder: false,
              }
            : state.edit,
        };
      });
    },

    refreshRecentSnapshot(vault) {
      set((state) => ({
        recentSnapshot: computeRecentIds(vault, state.pendingLastUsed),
      }));
    },

    reconcileVault(vault) {
      if (!vault) return;
      set((state) => {
        const resolved = resolveNearestExistingFolder(
          vault,
          state.currentFolderId,
          state.folderTrail,
        );
        const nextTrail = buildFolderTrail(vault, resolved);
        const folderChanged = resolved !== state.currentFolderId;
        const enteredHome = resolved === ROOT_ID && state.currentFolderId !== ROOT_ID;
        const nextRecent = enteredHome
          ? computeRecentIds(vault, state.pendingLastUsed)
          : state.recentSnapshot.filter(
              (id) => isOnTree(vault, id) && vault.nodes[id]?.kind === 'entry',
            );
        // 検索開始後に一致した行も、初めて表示した順に末尾へ固定する。
        let searchOrder = state.searchOrder;
        if (state.searchQuery.trim()) {
          const ids = new Set(searchOrder);
          for (const hit of search(vault, state.searchQuery)) ids.add(hit.entry.id);
          if (ids.size !== searchOrder.length) searchOrder = [...ids];
        }

        let nextEdit = state.edit;
        if (folderChanged) {
          const keepRenaming =
            state.edit.renaming !== null && isOnTree(vault, state.edit.renaming)
              ? state.edit.renaming
              : null;
          nextEdit = {
            ...state.edit,
            selection: new Set<NodeId>(),
            anchorId: null,
            renaming: keepRenaming,
            creatingFolder: false,
          };
        } else {
          let selectionChanged = false;
          const nextSelection = new Set<NodeId>();
          for (const id of state.edit.selection) {
            if (isOnTree(vault, id) && vault.nodes[id]?.parentId === resolved) {
              nextSelection.add(id);
            } else {
              selectionChanged = true;
            }
          }
          const nextAnchor =
            state.edit.anchorId !== null &&
            isOnTree(vault, state.edit.anchorId) &&
            vault.nodes[state.edit.anchorId]?.parentId === resolved
              ? state.edit.anchorId
              : null;
          const nextRenaming =
            state.edit.renaming !== null && isOnTree(vault, state.edit.renaming)
              ? state.edit.renaming
              : null;
          if (
            selectionChanged ||
            nextAnchor !== state.edit.anchorId ||
            nextRenaming !== state.edit.renaming
          ) {
            nextEdit = {
              ...state.edit,
              selection: selectionChanged ? nextSelection : state.edit.selection,
              anchorId: nextAnchor,
              renaming: nextRenaming,
            };
          }
        }

        return {
          currentFolderId: resolved,
          folderTrail: nextTrail,
          recentSnapshot: nextRecent,
          searchOrder,
          edit: nextEdit,
        };
      });
    },

    showToast(options) {
      const id = ++toastSeq;
      set({
        toast: {
          id,
          message: options.message,
          tone: options.tone ?? 'default',
          durationMs: options.durationMs ?? DEFAULT_TOAST_DURATION_MS,
          action: options.action,
        },
      });
      return id;
    },

    dismissToast(id) {
      set((state) => {
        if (!state.toast) return state;
        if (id !== undefined && state.toast.id !== id) return state;
        return { toast: null };
      });
    },

    pushOverlay(entry) {
      set((state) => ({
        overlayStack: [...state.overlayStack.filter((item) => item.id !== entry.id), entry],
      }));
    },

    removeOverlay(id) {
      set((state) => {
        if (!state.overlayStack.some((item) => item.id === id)) return state;
        return {
          overlayStack: state.overlayStack.filter((item) => item.id !== id),
        };
      });
    },

    closeTopOverlay() {
      const stack = get().overlayStack;
      if (stack.length === 0) return false;
      const top = stack[stack.length - 1]!;
      if (top.onClose?.() === false) return false;
      set((state) => {
        if (!state.overlayStack.some((item) => item.id === top.id)) return state;
        return { overlayStack: state.overlayStack.filter((item) => item.id !== top.id) };
      });
      return true;
    },

    recordLastUsed(entryId, timestamp) {
      set((state) => {
        const next = new Map(state.pendingLastUsed);
        const prev = next.get(entryId);
        next.set(entryId, prev !== undefined ? Math.max(prev, timestamp) : timestamp);
        return { pendingLastUsed: next };
      });
    },

    clearCommittedLastUsed(flushed) {
      set((state) => {
        const next = new Map(state.pendingLastUsed);
        let changed = false;
        for (const [id, ts] of flushed) {
          const current = next.get(id);
          if (current !== undefined && current <= ts) {
            next.delete(id);
            changed = true;
          }
        }
        return changed ? { pendingLastUsed: next } : state;
      });
    },

    openManualImport(openedAt) {
      set((state) => ({
        activeImportScreen: 'manual',
        hasImportDraft: false,
        manualOpenedAt: openedAt ?? state.currentFolderId,
        bulkImportResult: null,
      }));
    },

    closeManualImport() {
      set((state) =>
        state.activeImportScreen === 'manual'
          ? { activeImportScreen: 'none', hasImportDraft: false }
          : state,
      );
    },

    openBulkImport(initialResult = null) {
      set({
        activeImportScreen: 'bulk',
        hasImportDraft: false,
        bulkImportResult: initialResult,
      });
    },

    setBulkImportResult(result) {
      set({ bulkImportResult: result, hasImportDraft: false });
    },

    closeBulkImport() {
      set({
        activeImportScreen: 'none',
        hasImportDraft: false,
        bulkImportResult: null,
      });
    },

    startImport(request) {
      set({
        pendingImport: request,
        pendingImportSeq: ++importSeq,
        settingsPage: null,
        trashOpen: false,
      });
    },

    clearPendingImport() {
      set({ pendingImport: null });
    },

    highlightEntry(entryId, durationMs = DEFAULT_HIGHLIGHT_DURATION_MS) {
      cancelHighlightTimer();
      set({ highlightedId: entryId });
      highlightTimer = setTimeout(() => {
        highlightTimer = null;
        set((state) => (state.highlightedId === entryId ? { highlightedId: null } : state));
      }, durationMs);
    },

    clearHighlight() {
      cancelHighlightTimer();
      set({ highlightedId: null });
    },

    openTrash() {
      set({ trashOpen: true });
    },

    closeTrash() {
      set({ trashOpen: false });
    },

    setEditMode(enabled) {
      set((state) => {
        if (state.edit.editMode === enabled) return state;
        return {
          edit: {
            ...state.edit,
            editMode: enabled,
            selection: enabled ? state.edit.selection : new Set<NodeId>(),
            anchorId: enabled ? state.edit.anchorId : null,
          },
        };
      });
    },

    toggleEditMode() {
      const current = get().edit.editMode;
      get().setEditMode(!current);
    },

    toggleSelect(id) {
      set((state) => {
        const next = new Set(state.edit.selection);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return {
          edit: {
            ...state.edit,
            selection: next,
            anchorId: id,
          },
        };
      });
    },

    selectRange(targetId, orderedIds) {
      set((state) => {
        const next = new Set(state.edit.selection);
        const anchor = state.edit.anchorId;
        const targetIdx = orderedIds.indexOf(targetId);
        const anchorIdx = anchor !== null ? orderedIds.indexOf(anchor) : -1;
        if (targetIdx === -1) return state;
        if (anchorIdx === -1) {
          next.add(targetId);
          return {
            edit: {
              ...state.edit,
              selection: next,
              anchorId: targetId,
            },
          };
        }
        const from = Math.min(anchorIdx, targetIdx);
        const to = Math.max(anchorIdx, targetIdx);
        for (let i = from; i <= to; i++) {
          next.add(orderedIds[i]!);
        }
        return {
          edit: {
            ...state.edit,
            selection: next,
          },
        };
      });
    },

    clearSelection() {
      set((state) => {
        if (state.edit.selection.size === 0 && state.edit.anchorId === null) return state;
        return {
          edit: {
            ...state.edit,
            selection: new Set<NodeId>(),
            anchorId: null,
          },
        };
      });
    },

    startRenaming(id) {
      set((state) => ({
        edit: {
          ...state.edit,
          renaming: id,
          creatingFolder: false,
        },
      }));
    },

    stopRenaming() {
      set((state) => {
        if (state.edit.renaming === null) return state;
        return {
          edit: {
            ...state.edit,
            renaming: null,
          },
        };
      });
    },

    startCreatingFolder(vault) {
      set((state) => {
        const wasSearching = normalizeSearchQuery(state.searchQuery).length > 0;
        const shouldRefreshRecent =
          wasSearching && state.currentFolderId === ROOT_ID && Boolean(vault);
        return {
          searchQuery: '',
          searchOrder: [],
          recentSnapshot: shouldRefreshRecent
            ? computeRecentIds(vault, state.pendingLastUsed)
            : state.recentSnapshot,
          edit: {
            ...state.edit,
            creatingFolder: true,
            renaming: null,
          },
        };
      });
    },

    stopCreatingFolder() {
      set((state) => {
        if (!state.edit.creatingFolder) return state;
        return {
          edit: {
            ...state.edit,
            creatingFolder: false,
          },
        };
      });
    },

    setUndo(undo) {
      set((state) => ({
        edit: {
          ...state.edit,
          undo,
        },
      }));
    },

    clearUndo() {
      set((state) => {
        if (state.edit.undo === null) return state;
        return {
          edit: {
            ...state.edit,
            undo: null,
          },
        };
      });
    },

    resetEdit() {
      set({ edit: createInitialEditSlice() });
    },

    reset() {
      cancelHighlightTimer();
      set(initialState());
    },
  }));
}

export type BrowseStore = ReturnType<typeof createBrowseStore>;

const cleared = { vault: null, dek: null, rev: null };
const clipboardWarnings = {
  failed: 'クリップボードの自動消去に失敗しました。',
  schedule: 'クリップボードの自動消去を予約できませんでした。',
  invalid:
    'クリップボードの消去秒数が不正なため、自動消去できません。設定で秒数を入力し直してください。',
};
type PanelState = {
  notice: string | null;
  settings: Settings;
  invalidSettings: InvalidSettings;
  invalidClipboardDelay: boolean;
  settingsReadFailed: boolean;
  clipboardWarning: string | null;
  importWarning: string | null;
} & (
  | { status: 'unlocked'; vault: Vault; dek: CryptoKey; rev: number }
  | ({ status: 'loading' | 'setup' | 'locked' | 'unsupported' | 'error' } & typeof cleared)
);

interface Options extends RepoOptions {
  session?: StorageArea;
  notify?: typeof broadcast;
  clock?: ClockStore;
  codeCache?: CodeCache;
  lastUsedDebounceMs?: number;
}

const existing = 'ボールトは既に作成されています。';

function logUnexpectedError(error: unknown) {
  if (!(error instanceof LockedError || error instanceof WrongPasswordError)) logger.error(error);
}

export function isQuotaExceededError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = 'name' in error ? (error as { name?: unknown }).name : undefined;
  if (name === 'QuotaExceededError') return true;
  const message = 'message' in error ? (error as { message?: unknown }).message : undefined;
  return typeof message === 'string' && /QUOTA_BYTES|quota exceeded/i.test(message);
}

export function errorMessage(
  error: unknown,
  fallback = '処理に失敗しました。もう一度お試しください。',
) {
  if (error instanceof WrongPasswordError) return 'パスワードが違います';
  if (error instanceof KdfLimitError)
    return '反復回数が上限を超えているため、鍵の導出を中止しました。';
  if (error instanceof UnsupportedFormatError) return 'このボールトの形式には対応していません。';
  if (error instanceof VaultDataError) {
    switch (error.stage) {
      case 'decrypt':
        return 'ボールトを復号できませんでした。破損の可能性があります。バックアップからの復元手順を確認してください。';
      case 'json':
        return '復号したボールトのデータを読み取れませんでした。';
      case 'schema':
        return 'ボールトの内容を検証できませんでした。拡張機能のバージョンを確認してください。';
    }
  }
  if (error instanceof InvalidVaultMutationError)
    return '変更内容の検証に失敗したため保存を中止しました。ボールトのデータは保持されています。';
  if (error instanceof CorruptedVaultError)
    return 'ボールトが破損しています。別の Chrome プロファイルでバックアップを復元してください。';
  if (isQuotaExceededError(error))
    return '保存容量の上限に達したため保存できませんでした。不要な項目やゴミ箱を整理してください。';
  return fallback;
}

export function createPanelStore({
  local = chrome.storage.local,
  session = chrome.storage.session,
  withLock = withWebLock,
  iterations = DEFAULT_KDF_ITERATIONS,
  notify = broadcast,
  clock = createClockStore(),
  codeCache = createCodeCache(),
  lastUsedDebounceMs = LAST_USED_DEBOUNCE_MS,
}: Options = {}) {
  const browse = createBrowseStore();
  const printJobs = createPrintJobs();
  let state: PanelState = {
    status: 'loading',
    ...cleared,
    notice: null,
    settings: DEFAULT_SETTINGS,
    invalidSettings: NO_INVALID_SETTINGS,
    invalidClipboardDelay: false,
    settingsReadFailed: false,
    clipboardWarning: null,
    importWarning: null,
  };
  const listeners = new Set<() => void>();
  const cleanups = new Set<() => void>();
  const unlockedHooks = new Set<() => void>();
  let generation = 0;
  let creating = false;
  let lastUsedTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing: Promise<void> | null = null;

  const getSnapshot = () => state;
  function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function publish(next: PanelState) {
    state = next;
    for (const listener of listeners) listener();
  }
  function update(vault: Vault, rev: number) {
    if (state.status !== 'unlocked') return;
    browse.getState().reconcileVault(vault);
    codeCache.syncWithVault(vault);
    publish({ ...state, vault, rev });
  }
  const repo = createVaultRepo(getSnapshot, update, { local, withLock, iterations });

  // 別ウィンドウの変更を取りこぼさないよう、読み出しから部分更新までを直列化する。
  function saveSetting(change: (current: Settings) => Partial<Settings>) {
    return withLock('totp-tree:settings', async () => {
      const current = await getSettings(local);
      await updateSettings(change(current), local);
    });
  }

  function cancelLastUsedTimer() {
    if (lastUsedTimer !== null) {
      clearTimeout(lastUsedTimer);
      lastUsedTimer = null;
    }
  }

  async function flushLastUsed(): Promise<void> {
    const start = generation;
    cancelLastUsedTimer();
    if (flushing) {
      await flushing;
    }
    if (start !== generation) return;
    const pending = new Map(browse.getState().pendingLastUsed);
    if (pending.size === 0 || state.status !== 'unlocked') return;

    const run = (async () => {
      await repo.mutate((vault) => {
        let next = vault;
        let updatedAny = false;
        for (const [entryId, timestamp] of pending) {
          const current = next.nodes[entryId];
          if (!current || current.kind !== 'entry') continue;
          if (current.lastUsedAt !== undefined && current.lastUsedAt >= timestamp) continue;
          const res = updateEntry(next, entryId, { lastUsedAt: timestamp });
          if (res.ok) {
            next = res.value;
            updatedAny = true;
          }
          // NOT_FOUND 等（他ウィンドウで削除済み）は飛ばして残りを保存する。
        }
        return { ok: true, value: updatedAny ? next : vault };
      });
      if (start === generation) browse.getState().clearCommittedLastUsed(pending);
    })();

    flushing = run;
    try {
      await run;
    } finally {
      if (flushing === run) flushing = null;
    }
  }

  function recordLastUsed(entryId: NodeId, timestamp: number) {
    browse.getState().recordLastUsed(entryId, timestamp);
    cancelLastUsedTimer();
    lastUsedTimer = setTimeout(() => {
      lastUsedTimer = null;
      void flushLastUsed().catch(logUnexpectedError);
    }, lastUsedDebounceMs);
  }

  function enterUnlocked(vault: Vault, rev: number, dek: CryptoKey, notice: string | null) {
    cancelLastUsedTimer();
    browse.getState().reset();
    browse.getState().refreshRecentSnapshot(vault);
    codeCache.syncWithVault(vault);
    publish({ ...state, status: 'unlocked', vault, rev, dek, notice });
    if (notice) browse.getState().showToast({ message: notice });
    for (const hook of unlockedHooks) {
      try {
        hook();
      } catch (error) {
        // 1件が失敗しても残りを実行する。
        logger.error(error);
      }
    }
  }

  function onLock(fn: () => void) {
    cleanups.add(fn);
    return () => cleanups.delete(fn);
  }

  onLock(clearDownloads);
  onLock(printJobs.clear);

  async function verifyPassword(password: string): Promise<boolean> {
    const blob = await repo.readBlob();
    if (!blob) throw new CorruptedVaultError();
    return verifyVaultPassword(blob, password);
  }

  // ロック解除（起動時の復元や他のパネルでの解除を含む）でブラウズ画面に入った直後に呼ぶ。
  function onUnlocked(fn: () => void) {
    unlockedHooks.add(fn);
    return () => unlockedHooks.delete(fn);
  }

  function lockLocal() {
    // 進行中の復号結果でロック状態が上書きされるのを防ぐ。
    generation++;
    cancelLastUsedTimer();
    flushing = null;
    clock.getState().stop();
    codeCache.clear();
    const { pendingImport, bulkImportResult, hasImportDraft } = browse.getState();
    const importWarning =
      pendingImport || bulkImportResult || hasImportDraft
        ? DISCARDED_IMPORT_MESSAGE
        : state.importWarning;
    browse.getState().reset();
    if (state.status === 'loading') {
      // ロック通知後は削除できなかった鍵で再開せず、ボールトの有無だけを確認する。
      void loadInitialState(null, false);
      return;
    }
    if (state.status !== 'unlocked') return;
    state = { ...state, status: 'locked', ...cleared, notice: null, importWarning };
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch (error) {
        // 1件が失敗しても残りのキャッシュをすべて破棄する。
        logger.error(error);
      }
    }
    publish(state);
  }

  async function lockNow() {
    // 最終使用時刻の保存が別ウィンドウの書き込み待ちでも、手動ロックを優先する。
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        flushLastUsed().catch(logUnexpectedError),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 500);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    let sessionCleared = false;
    try {
      await lockVault(session, notify, withLock);
      sessionCleared = true;
    } finally {
      lockLocal();
      if (state.status === 'locked') {
        const warning = SESSION_KEY_REMAINING_WARNING;
        // 再試行後も他の案内は残す。
        const otherNotice = state.notice?.replace(warning, '') || null;
        const notice = sessionCleared ? otherNotice : warning + (otherNotice ?? '');
        if (notice !== state.notice) publish({ ...state, notice });
      }
    }
  }

  async function failed(error: unknown) {
    const isUnsupported = error instanceof UnsupportedFormatError;
    const isCorrupted = error instanceof CorruptedVaultError;
    if (!isUnsupported && !isCorrupted && state.status === 'unlocked') {
      logUnexpectedError(error);
      browse.getState().showToast({
        message: errorMessage(error),
        tone: 'error',
        durationMs: 4000,
      });
      return;
    }
    const wasUnlocked = state.status === 'unlocked';
    if (wasUnlocked) lockLocal();
    const warnIfKeyRemains = (lockError: unknown) => {
      logUnexpectedError(lockError);
      if (state.status !== 'locked' && state.status !== 'unsupported') return;
      if (state.notice?.includes(SESSION_KEY_REMAINING_WARNING)) return;
      const notice = state.notice
        ? `${SESSION_KEY_REMAINING_WARNING}${state.notice}`
        : SESSION_KEY_REMAINING_WARNING;
      publish({ ...state, notice });
    };
    if (isUnsupported) {
      logger.error(error);
      publish({ ...state, status: 'unsupported', ...cleared, notice: null });
      await lockVault(session, notify, withLock).catch(warnIfKeyRemains);
    } else {
      logUnexpectedError(error);
      const status = isCorrupted ? 'locked' : 'error';
      publish({ ...state, status, ...cleared, notice: errorMessage(error) });
      if (isCorrupted) {
        await lockVault(session, notify, withLock).catch(warnIfKeyRemains);
      }
    }
  }

  async function loadSettings() {
    try {
      const { settings } = await local.get('settings');
      publish({ ...state, ...readSettings(settings), settingsReadFailed: false });
    } catch (error) {
      // 読み取り失敗時は直前の設定（初回は既定値）を維持する。
      logger.error(error);
      publish({ ...state, settingsReadFailed: true });
    }
  }

  function syncClipboardWarning(value: unknown) {
    const reason =
      value === true ? 'failed' : value === 'schedule' || value === 'invalid' ? value : null;
    const clipboardWarning = reason ? clipboardWarnings[reason] + '手動で消去してください。' : null;
    if (state.clipboardWarning !== clipboardWarning) publish({ ...state, clipboardWarning });
  }

  async function reportClipboardFailure(reason: 'schedule' | 'invalid') {
    syncClipboardWarning(reason);
    await session.set({ clipboardClearFailed: reason }).catch(logger.error);
  }

  async function dismissClipboardWarning() {
    const current = state.clipboardWarning;
    try {
      await session.remove(['clipboardClearFailed']);
      if (state.clipboardWarning === current) syncClipboardWarning(null);
    } catch (error) {
      logger.error(error);
    }
  }

  function reportImportWarning(message: string) {
    if (state.importWarning !== message) publish({ ...state, importWarning: message });
  }

  function dismissImportWarning() {
    if (state.importWarning !== null) publish({ ...state, importWarning: null });
  }

  // 起動・他のパネルの解除・新規作成時に保存済みの状態と同期する。
  function initialize(notice: string | null = null) {
    return loadInitialState(notice, true);
  }

  function loadInitialState(notice: string | null, resume: boolean) {
    const start = generation;
    if (state.status === 'error') publish({ ...state, status: 'loading', notice: null });
    void loadSettings();
    return withLock(VAULT_LOCK, async () => {
      if (start !== generation || state.status === 'unlocked') return;
      const blob = await repo.readBlob();
      if (start !== generation) return;
      if (!blob) {
        publish({ ...state, status: 'setup', ...cleared, notice });
        return;
      }
      const raw = resume ? await resumeSession(session, local, withLock, notify) : null;
      try {
        if (start !== generation) return;
        if (!raw) {
          publish({ ...state, status: 'locked', ...cleared, notice });
          return;
        }
        const dek = await importDek(raw);
        const vault = await decryptVaultData(blob.data, dek);
        if (start === generation) enterUnlocked(vault, blob.rev, dek, notice);
      } finally {
        raw?.fill(0);
      }
    })
      .catch((error) => {
        if (start === generation) return failed(error);
      })
      .then(async () => {
        if (start !== generation) return;
        const pending = await session.get('clipboardClearFailed').catch(logger.error);
        if (pending?.clipboardClearFailed) syncClipboardWarning(pending.clipboardClearFailed);
      });
  }

  function unlock(password: string) {
    const start = generation;
    return withLock(VAULT_LOCK, async () => {
      const blob = await repo.readBlob();
      if (!blob) throw new CorruptedVaultError();
      const { rawDek, dek, vault } = await unlockVaultBlob(blob, password);
      try {
        if (start !== generation) return;
        await saveSession(rawDek, session, withLock, () => start === generation);
      } finally {
        rawDek.fill(0);
      }
      if (start !== generation) return;
      enterUnlocked(vault, blob.rev, dek, null);
      if (blob.kdf.iterations < iterations) {
        // 画面更新を先に行い、失敗時は次回の解除で再試行する。
        setTimeout(() => {
          if (state.dek === dek) void repo.upgradeIterations(password).catch(logUnexpectedError);
        }, 0);
      }
    }).catch((error) => {
      if (error instanceof UnsupportedFormatError) return failed(error);
      else throw error;
    });
  }

  async function setup(password: string) {
    const start = generation;
    creating = true;
    try {
      await repo.createInitial(password);
      if (start === generation) {
        try {
          await unlock(password);
        } catch (error) {
          logUnexpectedError(error);
          await initialize(
            'ボールトは作成済みです。ロック解除に失敗したため、もう一度解除してください。',
          );
          return;
        }
      }
      if (start !== generation) await initialize();
    } catch (error) {
      if (error instanceof AlreadyExistsError) await initialize(existing);
      else throw error;
    } finally {
      creating = false;
    }
  }

  function receive(
    msg: unknown,
    sender: chrome.runtime.MessageSender,
    reply: (r: PrintJobResponse) => void,
  ) {
    if (!isOwnSender(sender) || !isMsg(msg)) return;
    switch (msg.type) {
      case 'VAULT_LOCKED':
        if (isFromExtensionPage(sender)) {
          lockLocal();
          if (
            msg.sessionCleared === false &&
            (state.status === 'locked' || state.status === 'unsupported') &&
            !state.notice?.includes(SESSION_KEY_REMAINING_WARNING)
          ) {
            const notice = state.notice
              ? `${SESSION_KEY_REMAINING_WARNING}${state.notice}`
              : SESSION_KEY_REMAINING_WARNING;
            publish({ ...state, notice });
          }
        }
        return;
      case 'CLIPBOARD_CLEAR_FAILED':
        if (isFromOffscreen(sender)) syncClipboardWarning(true);
        return;
      case 'ACTIVITY':
      case 'START_QR_CAPTURE':
      case 'CANCEL_QR_CAPTURE':
      case 'QR_REGION_SELECTED':
      case 'QR_CAPTURE_CANCELLED':
      case 'QR_CAPTURED':
      case 'QR_CAPTURE_FAILED':
        return;
      case 'GET_PRINT_JOB':
        if (state.status === 'unlocked') printJobs.receive(msg.jobId, sender, reply);
        return;
      default:
        assertNever(msg);
    }
  }

  function connect() {
    const onSession: StorageListener = ({ dek, clipboardClearFailed }) => {
      if (clipboardClearFailed) syncClipboardWarning(clipboardClearFailed.newValue);
      if (!dek) return;
      if (dek.newValue === undefined) lockLocal();
      else if (state.status === 'locked' || state.status === 'loading')
        void initialize(state.notice === existing ? existing : null);
    };
    const onLocal: StorageListener = ({ vault, settings }) => {
      if (settings) {
        publish({ ...state, ...readSettings(settings.newValue), settingsReadFailed: false });
      }
      if (vault && !creating && state.status === 'setup') void initialize(existing);
    };
    const unsubscribe = repo.subscribe(update, failed);
    local.onChanged.addListener(onLocal);
    session.onChanged.addListener(onSession);
    chrome.runtime.onMessage.addListener(receive);
    return () => {
      unsubscribe();
      local.onChanged.removeListener(onLocal);
      session.onChanged.removeListener(onSession);
      chrome.runtime.onMessage.removeListener(receive);
    };
  }

  return {
    getSnapshot,
    subscribe,
    connect,
    initialize,
    setup,
    unlock,
    verifyPassword,
    getSettings: () => getCopySettings(local),
    loadSettings,
    reportClipboardFailure,
    dismissClipboardWarning,
    reportImportWarning,
    dismissImportWarning,
    saveSetting,
    printJobs,
    iterations,
    repo,
    onLock,
    onUnlocked,
    lockLocal,
    lockNow,
    browse,
    clock,
    codeCache,
    notify,
    recordLastUsed,
    flushLastUsed,
  };
}

export type PanelStore = ReturnType<typeof createPanelStore>;
