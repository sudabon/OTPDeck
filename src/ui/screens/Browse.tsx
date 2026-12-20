import { Backup } from './Backup';
import { QrExport } from '../dialogs/QrExport';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useStore } from 'zustand';
import { effectiveEnvTag } from '../../core/envTag';
import { normalizeSearchQuery, search } from '../../core/search';
import {
  countEntries,
  createFolder,
  dissolveFolder,
  folderDepth,
  isOnTree,
  move,
  rename,
  reorder,
  setEnvTag,
  trash,
  wrapInNewFolder,
} from '../../core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type EnvTag,
  type FolderNode,
  type NodeId,
  type TreeNode,
  type Vault,
} from '../../core/types';
import { logger } from '../../logging/logger';
import { trackActivity } from '../activity';
import type { BreadcrumbItem } from '../components/Breadcrumb';
import { EntryRow } from '../components/EntryRow';
import { FolderRow } from '../components/FolderRow';
import { Header, type HeaderActionHandlers } from '../components/Header';
import { InlineNameInput } from '../components/InlineNameInput';
import { RowMenu, type RowMenuActionHandlers, type RowMenuPosition } from '../components/RowMenu';
import { SelectionActionBar } from '../components/SelectionActionBar';
import { SortableEntryRow, SortableFolderRow } from '../components/SortableRows';
import { Toast } from '../components/Toast';
import { copyCode } from '../copy';
import { ConfirmDialog } from '../dialogs/ConfirmDialog';
import { EntryEdit } from '../dialogs/EntryEdit';
import { FolderPicker } from '../dialogs/FolderPicker';
import { ImportDialog } from '../dialogs/ImportDialog';
import { WrapFolderDialog } from '../dialogs/WrapFolderDialog';
import {
  AUTO_EXPAND_DELAY_MS,
  buildInvalidDropTargets,
  buildJapaneseAnnouncements,
  createBrowseCollisionDetection,
  parseDropTarget,
} from '../edit/dnd';
import {
  findDuplicateSiblingName,
  hasDuplicateInTarget,
  runEdit,
  runUndo,
  withDuplicateMoveSuffix,
} from '../edit/editActions';
import {
  DEPTH_EXCEEDED_MESSAGE,
  EDIT_SUCCESS_MESSAGES,
  formatTrashConfirmMessage,
  type EditError,
} from '../edit/messages';
import { formatEntryCopyLabel, formatPath } from '../format';
import { isFocusLost, useInitialFocus } from '../focus';
import { useKeyboardNavigation, type RowDescriptor } from '../keyboard';
import { useQrPasteDrop } from '../qrPasteDrop';
import { buildFolderTrail, LOCK_FAILED_MESSAGE, type PanelStore } from '../store';
import { BulkImport } from './BulkImport';
import { ManualInput } from './ManualInput';
import { Search, type EntryMetaIndex } from './Search';
import { Trash } from './Trash';
import { Settings } from './Settings';
import styles from './Browse.module.css';

export interface BrowseProps {
  store: PanelStore;
  headerActions?: HeaderActionHandlers;
}

const DELETE_CONFIRM_OVERLAY_ID = 'delete-confirm';
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 6 } };
const KEYBOARD_SENSOR_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

function buildEntryMetaIndex(vault: Vault | null): Map<NodeId, EntryMetaIndex> {
  const index = new Map<NodeId, EntryMetaIndex>();
  if (!vault) return index;

  const visit = (folderId: NodeId, path: readonly string[], inheritedTag: EnvTag | undefined) => {
    const folder = vault.nodes[folderId];
    if (!folder || folder.kind !== 'folder' || folder.deletedAt !== undefined) return;
    const tag = folder.envTag ?? inheritedTag;

    for (const childId of folder.children) {
      const child = vault.nodes[childId];
      if (!child || child.deletedAt !== undefined) continue;
      if (child.kind === 'folder') {
        visit(child.id, [...path, child.name], tag);
      } else {
        index.set(child.id, {
          path,
          pathText: formatPath(path),
          metaText:
            child.account && child.issuer
              ? `${child.account} · ${child.issuer}`
              : child.account || child.issuer || '',
          copyLabel: formatEntryCopyLabel(path, child.name),
          envTag: tag,
        });
      }
    }
  };

  visit(ROOT_ID, [], undefined);
  return index;
}

const EMPTY_PATH: readonly string[] = [];
const EMPTY_NODES: TreeNode[] = [];
const EMPTY_ENTRIES: EntryNode[] = [];
const EMPTY_IDS: NodeId[] = [];
const EMPTY_INVALID_MAP: ReadonlyMap<NodeId, string> = new Map();

export function Browse({ store, headerActions }: BrowseProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const vault = snapshot.vault;
  const showNextWithin = snapshot.settings.showNextCodeWithinSeconds;
  const levelLabels = snapshot.settings.levelLabels;

  const currentFolderId = useStore(store.browse, (s) => s.currentFolderId);
  const searchQuery = useStore(store.browse, (s) => s.searchQuery);
  const searchOrder = useStore(store.browse, (s) => s.searchOrder);
  const recentSnapshot = useStore(store.browse, (s) => s.recentSnapshot);
  const activeImportScreen = useStore(store.browse, (s) => s.activeImportScreen);
  const manualOpenedAt = useStore(store.browse, (s) => s.manualOpenedAt);
  const pendingImport = useStore(store.browse, (s) => s.pendingImport);
  const pendingImportSeq = useStore(store.browse, (s) => s.pendingImportSeq);
  const highlightedId = useStore(store.browse, (s) => s.highlightedId);
  const backupOpen = useStore(store.browse, (s) => s.backupOpen);
  const trashOpen = useStore(store.browse, (s) => s.trashOpen);
  const settingsPage = useStore(store.browse, (s) => s.settingsPage);
  const editMode = useStore(store.browse, (s) => s.edit.editMode);
  const selection = useStore(store.browse, (s) => s.edit.selection);
  const renamingId = useStore(store.browse, (s) => s.edit.renaming);
  const creatingFolder = useStore(store.browse, (s) => s.edit.creatingFolder);

  const [rowMenu, setRowMenu] = useState<{
    nodeId: NodeId;
    position: RowMenuPosition;
    recent: boolean;
  } | null>(null);
  useEffect(() => {
    if (!rowMenu) return;
    const unsubscribe = store.subscribe(() => {
      const nextVault = store.getSnapshot().vault;
      if (!nextVault || !nextVault.nodes[rowMenu.nodeId] || !isOnTree(nextVault, rowMenu.nodeId)) {
        setRowMenu(null);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [rowMenu, store]);
  const [renameStart, setRenameStart] = useState({ name: '', recent: false });
  const renamingRecent = renameStart.recent;
  const [editingEntryId, setEditingEntryId] = useState<NodeId | null>(null);
  const [moveTargetIds, setMoveTargetIds] = useState<NodeId[] | null>(null);
  const [deleteTargetIds, setDeleteTargetIds] = useState<NodeId[] | null>(null);
  const [wrapDialogOpen, setWrapDialogOpen] = useState(false);
  const [manualQrFeedback, setManualQrFeedback] = useState<string | null>(null);

  // DnD 状態
  const [activeDragId, setActiveDragId] = useState<NodeId | null>(null);
  const [isKeyboardDrag, setIsKeyboardDrag] = useState(false);
  const [hoveredInvalidCrumbId, setHoveredInvalidCrumbId] = useState<NodeId | null>(null);
  const [dndA11yContainer, setDndA11yContainer] = useState<HTMLDivElement | null>(null);
  const activeDragIdRef = useRef<NodeId | null>(null);
  const isKeyboardDragRef = useRef(false);
  const autoExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoExpandTargetRef = useRef<NodeId | null>(null);

  const clearAutoExpandTimer = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    autoExpandTargetRef.current = null;
  }, []);

  useEffect(() => clearAutoExpandTimer, [clearAutoExpandTimer]);

  const clearManualQrFeedback = useCallback(() => setManualQrFeedback(null), []);
  const handleManualQrFeedback = useCallback((message: string) => {
    setManualQrFeedback(message);
  }, []);

  useQrPasteDrop({
    store,
    onManualQrFeedback: handleManualQrFeedback,
  });

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusKeysRef = useRef<string[] | null>(null);
  const [focusFallbackTick, setFocusFallbackTick] = useState(0);

  const scheduleFocusFallback = useCallback((keys: string[]) => {
    pendingFocusKeysRef.current = keys;
    setFocusFallbackTick((n) => n + 1);
  }, []);

  useEffect(() => trackActivity(window, store.notify), [store]);

  useEffect(() => {
    store.clock.getState().start();
    const detachVisibility = store.clock.getState().attachVisibility(document);
    const flushOnHidden = () => {
      if (document.visibilityState === 'hidden') {
        void store.flushLastUsed().catch(logger.error);
      }
    };
    document.addEventListener('visibilitychange', flushOnHidden);
    return () => {
      document.removeEventListener('visibilitychange', flushOnHidden);
      detachVisibility();
      store.clock.getState().stop();
    };
  }, [store]);

  const normalizedQuery = useMemo(() => normalizeSearchQuery(searchQuery), [searchQuery]);
  const isSearching = normalizedQuery.length > 0;

  const entryMeta = useMemo(() => buildEntryMetaIndex(vault), [vault]);

  const breadcrumbs = useMemo<BreadcrumbItem[]>(() => {
    if (!vault) return [{ id: ROOT_ID, name: 'ホーム' }];
    const trailIds = buildFolderTrail(vault, currentFolderId);
    return trailIds.map((id) => {
      if (id === ROOT_ID) return { id: ROOT_ID, name: 'ホーム' };
      const node = vault.nodes[id];
      return { id, name: node?.name ?? '' };
    });
  }, [vault, currentFolderId]);

  const recentEntries = useMemo<EntryNode[]>(() => {
    if (!vault || currentFolderId !== ROOT_ID || isSearching) return EMPTY_ENTRIES;
    const list: EntryNode[] = [];
    for (const id of recentSnapshot) {
      const node = vault.nodes[id];
      if (node && node.kind === 'entry' && isOnTree(vault, id)) {
        list.push(node);
      }
    }
    return list;
  }, [vault, currentFolderId, isSearching, recentSnapshot]);

  const folderChildren = useMemo<TreeNode[]>(() => {
    if (!vault || isSearching) return EMPTY_NODES;
    const folder = vault.nodes[currentFolderId];
    if (!folder || folder.kind !== 'folder') return EMPTY_NODES;
    const items: TreeNode[] = [];
    for (const childId of folder.children) {
      const child = vault.nodes[childId];
      if (!child || child.deletedAt !== undefined) continue;
      items.push(child);
    }
    return items;
  }, [vault, currentFolderId, isSearching]);

  const orderedChildIds = useMemo(
    () => (folderChildren.length === 0 ? EMPTY_IDS : folderChildren.map((c) => c.id)),
    [folderChildren],
  );

  const selectedOrderedIds = useMemo(
    () =>
      selection.size === 0 || orderedChildIds.length === 0
        ? EMPTY_IDS
        : orderedChildIds.filter((id) => selection.has(id)),
    [orderedChildIds, selection],
  );

  const searchHits = useMemo(() => {
    if (!vault || !isSearching) return [];
    const hits = search(vault, normalizedQuery);
    if (searchOrder.length === 0) return hits;
    const rank = new Map<NodeId, number>();
    for (let i = 0; i < searchOrder.length; i++) {
      rank.set(searchOrder[i]!, i);
    }
    return hits
      .map((hit, index) => ({ hit, order: rank.get(hit.entry.id), index }))
      .sort((a, b) => {
        if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
        if (a.order !== undefined) return -1;
        if (b.order !== undefined) return 1;
        return a.index - b.index;
      })
      .map(({ hit }) => hit);
  }, [vault, isSearching, normalizedQuery, searchOrder]);

  const isVaultEmpty = useMemo(() => {
    if (!vault) return true;
    const root = vault.nodes[ROOT_ID];
    if (!root || root.kind !== 'folder') return true;
    return !root.children.some((id) => {
      const child = vault.nodes[id];
      return Boolean(child && child.deletedAt === undefined);
    });
  }, [vault]);

  const rows = useMemo<RowDescriptor[]>(() => {
    if (isSearching) {
      return searchHits.map((hit) => ({
        key: `search:${hit.entry.id}`,
        kind: 'entry',
        id: hit.entry.id,
      }));
    }
    const list: RowDescriptor[] = [];
    for (const entry of recentEntries) {
      list.push({ key: `recent:${entry.id}`, kind: 'entry', id: entry.id });
    }
    for (const child of folderChildren) {
      list.push({
        key: `item:${child.id}`,
        kind: child.kind,
        id: child.id,
      });
    }
    return list;
  }, [isSearching, searchHits, recentEntries, folderChildren]);

  const invalidDropTargets = useMemo(() => {
    if (!vault || !activeDragId) return EMPTY_INVALID_MAP;
    const candidateFolderIds: NodeId[] = [
      ...folderChildren.filter((c) => c.kind === 'folder').map((c) => c.id),
      ...breadcrumbs.map((b) => b.id),
    ];
    return buildInvalidDropTargets(vault, activeDragId, candidateFolderIds);
  }, [vault, activeDragId, folderChildren, breadcrumbs]);

  const canCreateFolder = useMemo(() => {
    if (!vault) return false;
    return createFolder(vault, currentFolderId, 'x').ok;
  }, [vault, currentFolderId]);

  const canWrapSelected = useMemo(() => {
    if (!vault || selectedOrderedIds.length === 0) return false;
    return wrapInNewFolder(vault, selectedOrderedIds, 'x').ok;
  }, [vault, selectedOrderedIds]);

  const newFolderPlaceholder = useMemo(() => {
    if (!vault) return levelLabels[0];
    const nextDepth = folderDepth(vault, currentFolderId) + 1;
    const idx = Math.max(0, Math.min(levelLabels.length - 1, nextDepth - 1));
    return levelLabels[idx] ?? levelLabels[0];
  }, [vault, currentFolderId, levelLabels]);

  const handleOpenFolder = useCallback(
    (folderId: NodeId) => {
      store.browse.getState().openFolder(folderId, vault);
      scheduleFocusFallback([]);
    },
    [store, vault, scheduleFocusFallback],
  );

  const handleGoUp = useCallback(() => {
    const prevFolderId = store.browse.getState().goUp(vault);
    scheduleFocusFallback(prevFolderId ? [`item:${prevFolderId}`] : []);
    return prevFolderId;
  }, [store, vault, scheduleFocusFallback]);

  const handleNavigate = useCallback(
    (folderId: NodeId) => {
      store.browse.getState().navigateTo(folderId, vault);
      scheduleFocusFallback([]);
    },
    [store, vault, scheduleFocusFallback],
  );

  const handleCopyEntry = useCallback(
    (entryId: NodeId, kind: 'current' | 'next' = 'current') => {
      void copyCode(store, entryId, kind);
    },
    [store],
  );

  const handleCopyCurrent = useCallback(
    (entryId: NodeId) => {
      void copyCode(store, entryId, 'current');
    },
    [store],
  );

  const handleCopyNext = useCallback(
    (entryId: NodeId) => {
      void copyCode(store, entryId, 'next');
    },
    [store],
  );

  const handleLock = useCallback(() => {
    void store.lockNow().catch((error) => {
      logger.error(error);
      if (store.getSnapshot().status === 'unlocked') {
        store.browse.getState().showToast({
          message: LOCK_FAILED_MESSAGE,
          tone: 'error',
          durationMs: 4000,
        });
      }
    });
  }, [store]);

  const handleSearchChange = useCallback(
    (value: string) => {
      store.browse.getState().setSearchQuery(value, vault);
    },
    [store, vault],
  );

  const handleOpenManualAdd = useCallback(() => {
    setManualQrFeedback(null);
    store.browse.getState().openManualImport(store.browse.getState().currentFolderId);
  }, [store]);

  const handleOpenBulkImport = useCallback(() => {
    store.browse.getState().openBulkImport(null);
  }, [store]);

  const handleToggleEditMode = useCallback(() => {
    store.browse.getState().toggleEditMode();
  }, [store]);

  const handleOpenTrash = useCallback(() => {
    store.browse.getState().openTrash();
  }, [store]);

  const handleOpenRowMenu = useCallback((node: TreeNode, position: RowMenuPosition) => {
    setRowMenu({ nodeId: node.id, position, recent: false });
  }, []);

  const handleOpenRecentMenu = useCallback((node: EntryNode, position: RowMenuPosition) => {
    setRowMenu({ nodeId: node.id, position, recent: true });
  }, []);

  const handleCloseRowMenu = useCallback(() => {
    setRowMenu(null);
  }, []);

  const handleToggleSelect = useCallback(
    (id: NodeId, shiftKey: boolean) => {
      if (shiftKey) {
        store.browse.getState().selectRange(id, orderedChildIds);
      } else {
        store.browse.getState().toggleSelect(id);
      }
    },
    [store, orderedChildIds],
  );

  const handleStartCreateFolder = useCallback(() => {
    store.browse.getState().startCreatingFolder(store.getSnapshot().vault);
  }, [store]);

  const neighborRowKeys = useCallback(
    (excludedIds: ReadonlySet<NodeId>): string[] => {
      const firstIdx = rows.findIndex((row) => excludedIds.has(row.id));
      if (firstIdx < 0) return [];
      const keys: string[] = [];
      for (let i = firstIdx + 1; i < rows.length; i++) {
        if (!excludedIds.has(rows[i]!.id)) {
          keys.push(rows[i]!.key);
          break;
        }
      }
      for (let i = firstIdx - 1; i >= 0; i--) {
        if (!excludedIds.has(rows[i]!.id)) {
          keys.push(rows[i]!.key);
          break;
        }
      }
      return keys;
    },
    [rows],
  );

  const handleCommitCreateFolder = useCallback(
    (name: string, envTag?: EnvTag) => {
      const id = globalThis.crypto.randomUUID();
      store.browse.getState().stopCreatingFolder();
      void runEdit(store, 'createFolder', (v) => {
        const created = createFolder(v, currentFolderId, name, undefined, undefined, {
          genId: () => id,
        });
        if (!created.ok || envTag === undefined) return created;
        return setEnvTag(created.value, id, envTag);
      }).then((res) => {
        scheduleFocusFallback(res?.ok ? [`item:${id}`] : []);
      });
    },
    [store, currentFolderId, scheduleFocusFallback],
  );

  const handleCancelCreateFolder = useCallback(() => {
    store.browse.getState().stopCreatingFolder();
    scheduleFocusFallback([]);
  }, [store, scheduleFocusFallback]);

  const handleStartRename = useCallback(
    (nodeId: NodeId, recent = false) => {
      const node = vault?.nodes[nodeId];
      if (!node) return;
      setRenameStart({ name: node.name, recent });
      store.browse.getState().startRenaming(nodeId);
    },
    [store, vault],
  );

  const handleCommitRename = useCallback(
    (node: TreeNode, nextName: string) => {
      const targetKey = `${isSearching ? 'search' : renamingRecent ? 'recent' : 'item'}:${node.id}`;
      store.browse.getState().stopRenaming();
      scheduleFocusFallback([targetKey]);
      if (nextName === renameStart.name.trim()) return;
      void runEdit<EditError>(store, 'rename', (v) => {
        const current = v.nodes[node.id];
        if (current && current.name !== renameStart.name) {
          return { ok: false, error: { code: 'OUTDATED' } };
        }
        return rename(v, node.id, nextName);
      }).then(() => {
        scheduleFocusFallback([targetKey]);
      });
    },
    [store, isSearching, renamingRecent, renameStart.name, scheduleFocusFallback],
  );

  const handleCancelRename = useCallback(() => {
    const id = store.browse.getState().edit.renaming;
    const targetKey = id
      ? `${isSearching ? 'search' : renamingRecent ? 'recent' : 'item'}:${id}`
      : null;
    store.browse.getState().stopRenaming();
    scheduleFocusFallback(targetKey ? [targetKey] : []);
  }, [store, isSearching, renamingRecent, scheduleFocusFallback]);

  const handleSetEnvTag = useCallback(
    (folder: FolderNode, tag: EnvTag | undefined) => {
      void runEdit(store, 'setEnvTag', (v) => setEnvTag(v, folder.id, tag));
    },
    [store],
  );

  const handleDissolveFolder = useCallback(
    (folder: FolderNode) => {
      const candidates = [
        ...folder.children.map((id) => `item:${id}`),
        ...neighborRowKeys(new Set([folder.id])),
      ];
      void runEdit(store, 'dissolve', (v) => dissolveFolder(v, folder.id), {
        message: (_next, before) => {
          const target = before.nodes[folder.id];
          return target?.kind === 'folder' && target.envTag && target.children.length
            ? `${EDIT_SUCCESS_MESSAGES.dissolve}。環境タグ「${target.envTag}」も解除されました`
            : EDIT_SUCCESS_MESSAGES.dissolve;
        },
      }).then(() => {
        scheduleFocusFallback(candidates);
      });
    },
    [store, neighborRowKeys, scheduleFocusFallback],
  );

  const handleConfirmMove = useCallback(
    (destFolderId: NodeId) => {
      if (!moveTargetIds || moveTargetIds.length === 0) return;
      const idsToMove = moveTargetIds;
      const candidates = neighborRowKeys(new Set(idsToMove));
      setMoveTargetIds(null);
      void runEdit(store, 'move', (v) => move(v, idsToMove, destFolderId), {
        message: (_next, before) =>
          withDuplicateMoveSuffix(
            EDIT_SUCCESS_MESSAGES.move,
            hasDuplicateInTarget(before, destFolderId, idsToMove),
          ),
      }).then((res) => {
        if (res?.ok) {
          store.browse.getState().clearSelection();
        }
        scheduleFocusFallback(candidates);
      });
    },
    [store, moveTargetIds, neighborRowKeys, scheduleFocusFallback],
  );

  const handleConfirmWrap = useCallback(
    (name: string, envTag?: EnvTag) => {
      setWrapDialogOpen(false);
      if (selectedOrderedIds.length === 0) return;
      const idsToWrap = selectedOrderedIds;
      const exclude = new Set(idsToWrap);
      const candidates = neighborRowKeys(exclude);
      const newId = globalThis.crypto.randomUUID();
      void runEdit(
        store,
        'wrap',
        (v) => {
          const wrapped = wrapInNewFolder(v, idsToWrap, name, { genId: () => newId });
          if (!wrapped.ok || envTag === undefined) return wrapped;
          return setEnvTag(wrapped.value, newId, envTag);
        },
        {
          message: (_next, before) =>
            withDuplicateMoveSuffix(
              EDIT_SUCCESS_MESSAGES.wrap,
              findDuplicateSiblingName(before, currentFolderId, name, exclude) !== null,
            ),
        },
      ).then((res) => {
        if (res?.ok) {
          store.browse.getState().clearSelection();
        }
        scheduleFocusFallback(res?.ok ? [`item:${newId}`, ...candidates] : candidates);
      });
    },
    [store, selectedOrderedIds, currentFolderId, neighborRowKeys, scheduleFocusFallback],
  );

  const handleConfirmDelete = useCallback(() => {
    if (!deleteTargetIds || deleteTargetIds.length === 0) return;
    const idsToDelete = deleteTargetIds;
    const candidates = neighborRowKeys(new Set(idsToDelete));
    setDeleteTargetIds(null);
    void runEdit(store, 'trash', (v) => {
      const remaining = idsToDelete.filter((id) => isOnTree(v, id));
      if (!remaining.length) return { ok: false, error: { code: 'NOT_FOUND' } };
      return trash(v, remaining);
    }).then((res) => {
      if (res?.ok) {
        store.browse.getState().clearSelection();
      }
      scheduleFocusFallback(candidates);
    });
  }, [store, deleteTargetIds, neighborRowKeys, scheduleFocusFallback]);

  const handleAltReorder = useCallback(
    (nodeId: NodeId, direction: -1 | 1): boolean => {
      const idx = orderedChildIds.indexOf(nodeId);
      if (idx < 0) return false;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= orderedChildIds.length) return false;
      void runEdit(store, 'reorder', (v) => {
        const parent = v.nodes[currentFolderId];
        if (!parent || parent.kind !== 'folder') {
          return { ok: false, error: { code: 'NOT_FOUND', nodeId: currentFolderId } };
        }
        const from = parent.children.indexOf(nodeId);
        if (from < 0) return { ok: false, error: { code: 'NOT_FOUND', nodeId } };
        const to = from + direction;
        if (to < 0 || to >= parent.children.length) {
          return { ok: false, error: { code: 'INVALID_TARGET', nodeId: currentFolderId } };
        }
        return reorder(v, currentFolderId, from, to);
      });
      return true;
    },
    [store, orderedChildIds, currentFolderId],
  );

  const handleUndoShortcut = useCallback(() => {
    void runUndo(store).finally(() => {
      scheduleFocusFallback([]);
    });
  }, [store, scheduleFocusFallback]);

  // DnD センサー・衝突判定・イベントハンドラ
  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );

  const collisionDetection = useMemo(
    () => createBrowseCollisionDetection(() => isKeyboardDrag),
    [isKeyboardDrag],
  );

  const announcements = useMemo(() => buildJapaneseAnnouncements(vault), [vault]);
  const dndAccessibility = useMemo(
    () => ({ announcements, container: dndA11yContainer ?? undefined }),
    [announcements, dndA11yContainer],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      clearAutoExpandTimer();
      const id = String(event.active.id);
      const keyboard =
        typeof KeyboardEvent !== 'undefined' && event.activatorEvent instanceof KeyboardEvent;
      activeDragIdRef.current = id;
      isKeyboardDragRef.current = keyboard;
      setActiveDragId(id);
      setIsKeyboardDrag(keyboard);
      setHoveredInvalidCrumbId(null);
    },
    [clearAutoExpandTimer],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const parsed = parseDropTarget(event.over?.id);
      if (parsed?.kind === 'crumb' && invalidDropTargets.has(parsed.folderId)) {
        setHoveredInvalidCrumbId(parsed.folderId);
      } else {
        setHoveredInvalidCrumbId(null);
      }

      if (
        !isKeyboardDragRef.current &&
        parsed?.kind === 'into' &&
        !invalidDropTargets.has(parsed.folderId) &&
        parsed.folderId !== activeDragIdRef.current
      ) {
        if (autoExpandTargetRef.current !== parsed.folderId) {
          clearAutoExpandTimer();
          autoExpandTargetRef.current = parsed.folderId;
          const targetId = parsed.folderId;
          autoExpandTimerRef.current = setTimeout(() => {
            autoExpandTimerRef.current = null;
            autoExpandTargetRef.current = null;
            const latest = store.getSnapshot().vault;
            if (latest && isOnTree(latest, targetId)) {
              store.browse.getState().openFolder(targetId, latest);
            }
          }, AUTO_EXPAND_DELAY_MS);
        }
      } else {
        clearAutoExpandTimer();
      }
    },
    [store, invalidDropTargets, clearAutoExpandTimer],
  );

  const handleDragCancel = useCallback(() => {
    clearAutoExpandTimer();
    activeDragIdRef.current = null;
    isKeyboardDragRef.current = false;
    setActiveDragId(null);
    setIsKeyboardDrag(false);
    setHoveredInvalidCrumbId(null);
  }, [clearAutoExpandTimer]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      clearAutoExpandTimer();
      const draggedId = activeDragIdRef.current;
      activeDragIdRef.current = null;
      isKeyboardDragRef.current = false;
      setActiveDragId(null);
      setIsKeyboardDrag(false);
      setHoveredInvalidCrumbId(null);

      if (!draggedId) return;
      const latestVault = store.getSnapshot().vault;
      // 他ウィンドウでドラッグ中の項目が消えていたら何もせずトーストも出さない。
      if (!latestVault || !isOnTree(latestVault, draggedId)) return;

      const parsed = parseDropTarget(event.over?.id);
      if (!parsed) return;

      if (parsed.kind === 'into' || parsed.kind === 'crumb') {
        const destId = parsed.folderId;
        if (invalidDropTargets.has(destId) || !move(latestVault, [draggedId], destId).ok) {
          return;
        }
        void runEdit(
          store,
          'move',
          (v) => {
            if (!isOnTree(v, draggedId)) {
              return { ok: false, error: { code: 'NOT_FOUND', nodeId: draggedId } };
            }
            return move(v, [draggedId], destId);
          },
          {
            message: (_next, before) =>
              withDuplicateMoveSuffix(
                EDIT_SUCCESS_MESSAGES.move,
                hasDuplicateInTarget(before, destId, [draggedId]),
              ),
          },
        );
        return;
      }

      // sortable へのドロップ: 同じ親なら並べ替え、自動展開先ならその位置へ移動
      const overNodeId = parsed.nodeId;
      if (overNodeId === draggedId) return;
      const activeNode = latestVault.nodes[draggedId];
      const targetFolderId = store.browse.getState().currentFolderId;

      if (activeNode?.parentId === targetFolderId) {
        void runEdit(store, 'reorder', (v) => {
          const parent = v.nodes[targetFolderId];
          if (!parent || parent.kind !== 'folder') {
            return { ok: false, error: { code: 'NOT_FOUND', nodeId: targetFolderId } };
          }
          const from = parent.children.indexOf(draggedId);
          const to = parent.children.indexOf(overNodeId);
          if (from < 0 || to < 0) {
            return { ok: false, error: { code: 'NOT_FOUND' } };
          }
          return reorder(v, targetFolderId, from, to);
        });
      } else {
        if (!move(latestVault, [draggedId], targetFolderId).ok) {
          return;
        }
        void runEdit(
          store,
          'move',
          (v) => {
            const parent = v.nodes[targetFolderId];
            if (!parent || parent.kind !== 'folder') {
              return { ok: false, error: { code: 'NOT_FOUND', nodeId: targetFolderId } };
            }
            const idx = parent.children.indexOf(overNodeId);
            return move(v, [draggedId], targetFolderId, idx >= 0 ? idx : undefined);
          },
          {
            message: (_next, before) =>
              withDuplicateMoveSuffix(
                EDIT_SUCCESS_MESSAGES.move,
                hasDuplicateInTarget(before, targetFolderId, [draggedId]),
              ),
          },
        );
      }
    },
    [store, invalidDropTargets, clearAutoExpandTimer],
  );

  const [exportId, setExportId] = useState<string | null>(null);
  const closeExport = useCallback(() => {
    store.browse.setState({ qrExport: null });
    setExportId(null);
  }, [store]);
  const rowMenuHandlers = useMemo<RowMenuActionHandlers>(
    () => ({
      extraItems: (node) => [
        {
          id: 'qr-export',
          label: node.kind === 'entry' ? 'QRコードで書き出し' : '配下をQRで書き出し',
          onSelect: () => setExportId(node.id),
        },
      ],
      onRename: (node) => handleStartRename(node.id, rowMenu?.recent),
      onMove: (node) => setMoveTargetIds([node.id]),
      onDelete: (node) => setDeleteTargetIds([node.id]),
      onDissolveFolder: handleDissolveFolder,
      onSetEnvTag: handleSetEnvTag,
      onEditEntry: (node) => setEditingEntryId(node.id),
    }),
    [handleStartRename, rowMenu, handleDissolveFolder, handleSetEnvTag],
  );

  const resolvedHeaderActions = useMemo<HeaderActionHandlers>(
    () => ({
      ...headerActions,
      addMenu: headerActions?.addMenu ?? {
        onCreateFolder: handleStartCreateFolder,
        canCreateFolder,
        createFolderDisabledReason: DEPTH_EXCEEDED_MESSAGE,
        onManualAdd: handleOpenManualAdd,
        onBulkImport: handleOpenBulkImport,
      },
      onToggleEditMode: headerActions?.onToggleEditMode ?? handleToggleEditMode,
      headerMenu: headerActions?.headerMenu ?? {
        onBackup: () => store.browse.setState({ backupOpen: true }),
        onSettings: () => store.browse.setState({ settingsPage: 'settings' }),
        onOpenTrash: handleOpenTrash,
      },
    }),
    [
      headerActions,
      store,
      handleStartCreateFolder,
      canCreateFolder,
      handleOpenManualAdd,
      handleOpenBulkImport,
      handleToggleEditMode,
      handleOpenTrash,
    ],
  );

  const safeVault = vault ?? { schemaVersion: 1 as const, nodes: {} };

  const shellRef = useInitialFocus<HTMLDivElement>(!trashOpen && !settingsPage);
  const { registerRowRef, getTabIndex, handleRowFocus, getRowElement } = useKeyboardNavigation({
    browse: store.browse,
    vault: safeVault,
    currentFolderId,
    rows,
    searchInputRef,
    onOpenFolder: handleOpenFolder,
    onGoUp: handleGoUp,
    onCopyEntry: handleCopyEntry,
    onAltReorder: handleAltReorder,
    onUndo: handleUndoShortcut,
    isDragging: activeDragId !== null,
    browseHidden: trashOpen || !!settingsPage,
  });

  useLayoutEffect(() => {
    const keys = pendingFocusKeysRef.current;
    if (keys === null) return;
    pendingFocusKeysRef.current = null;
    if (trashOpen || settingsPage || store.browse.getState().overlayStack.length > 0) return;
    if (!isFocusLost()) return;
    for (const key of keys) {
      const el = getRowElement(key);
      if (el?.isConnected) {
        el.focus();
        return;
      }
    }
    for (const row of rows) {
      const el = getRowElement(row.key);
      if (el?.isConnected) {
        el.focus();
        return;
      }
    }
    searchInputRef.current?.focus();
  }, [focusFallbackTick, rows, trashOpen, settingsPage, store, getRowElement]);

  const renderRenameSlot = useCallback(
    (node: TreeNode) => {
      if (!vault) return null;
      const parentId = node.parentId ?? ROOT_ID;
      const exclude = new Set<NodeId>([node.id]);
      return (
        <InlineNameInput
          initialValue={renameStart.name}
          selectAllOnMount={true}
          ariaLabel="名前を変更"
          suggestEnvTagEnabled={false}
          commitOnBlur={true}
          findDuplicateName={(val) => findDuplicateSiblingName(vault, parentId, val, exclude)}
          onCommit={(nextName) => handleCommitRename(node, nextName)}
          onCancel={handleCancelRename}
          testId="rename-input"
        />
      );
    },
    [vault, renameStart.name, handleCommitRename, handleCancelRename],
  );

  const deleteConfirmInfo = useMemo(() => {
    if (!vault || !deleteTargetIds || deleteTargetIds.length === 0) return null;
    const targets: Array<{ kind: 'folder' | 'entry'; name: string }> = [];
    let totalEntries = 0;
    for (const id of deleteTargetIds) {
      const node = vault.nodes[id];
      if (!node || !isOnTree(vault, id)) continue;
      targets.push({ kind: node.kind, name: node.name });
      totalEntries += node.kind === 'entry' ? 1 : countEntries(vault, id);
    }
    if (targets.length === 0) return null;
    return {
      message: formatTrashConfirmMessage(targets, totalEntries),
    };
  }, [vault, deleteTargetIds]);

  useEffect(() => {
    const unsubscribeVault = store.subscribe(() => {
      const nextVault = store.getSnapshot().vault;
      if (!nextVault) return;
      setEditingEntryId((id) =>
        id && nextVault.nodes[id]?.kind === 'entry' && isOnTree(nextVault, id) ? id : null,
      );
      setDeleteTargetIds((ids) => {
        if (!ids) return null;
        return ids.some((id) => isOnTree(nextVault, id)) ? ids : null;
      });
    });
    const unsubscribeBrowse = store.browse.subscribe((browseState) => {
      if (browseState.edit.selection.size === 0) {
        setWrapDialogOpen(false);
      }
    });
    return () => {
      unsubscribeVault();
      unsubscribeBrowse();
    };
  }, [store]);

  if (!vault) return null;

  if (settingsPage) {
    return (
      <>
        <Settings
          store={store}
          settings={snapshot.settings}
          page={settingsPage}
          invalidSettings={snapshot.invalidSettings}
          invalidClipboardDelay={snapshot.invalidClipboardDelay}
        />
        <Toast browse={store.browse} />
      </>
    );
  }

  if (trashOpen) {
    return <Trash store={store} onBack={() => store.browse.getState().closeTrash()} />;
  }

  const recentCount = recentEntries.length;
  const dndEnabled = editMode && !isSearching;
  const activeDragNode = activeDragId ? vault.nodes[activeDragId] : null;

  const renderFolderList = () => (
    <div className={styles.list} data-testid="folder-list">
      {folderChildren.map((child, idx) => {
        const rowIndex = recentCount + idx;
        const key = `item:${child.id}`;
        if (child.kind === 'folder') {
          const folder: FolderNode = child;
          const commonProps = {
            folder,
            envTag: effectiveEnvTag(vault, folder.id),
            entryCount: countEntries(vault, folder.id),
            tabIndex: getTabIndex(rowIndex),
            buttonRef: (el: HTMLButtonElement | null) => registerRowRef(key, el),
            onFocus: () => handleRowFocus(rowIndex),
            onOpen: handleOpenFolder,
            editMode,
            selected: selection.has(folder.id),
            onToggleSelect: handleToggleSelect,
            onStartRename: handleStartRename,
            isRenaming: renamingId === folder.id,
            renameSlot: renamingId === folder.id ? renderRenameSlot(folder) : undefined,
            onOpenMenu: handleOpenRowMenu,
            invalidDropReason: invalidDropTargets.get(folder.id) ?? null,
          };
          return dndEnabled ? (
            <SortableFolderRow
              key={key}
              dndEnabled={true}
              draggingActive={activeDragId !== null}
              {...commonProps}
            />
          ) : (
            <FolderRow key={key} {...commonProps} />
          );
        }
        const entry: EntryNode = child;
        const meta = entryMeta.get(entry.id);
        const isRenaming = !renamingRecent && renamingId === entry.id;
        const commonProps = {
          rowKey: key,
          rowIndex,
          entry,
          path: meta?.path ?? EMPTY_PATH,
          pathText: meta?.pathText,
          copyLabel: meta?.copyLabel,
          envTag: meta?.envTag,
          showPath: false,
          isHighlighted: highlightedId === entry.id,
          showNextWithin,
          clock: store.clock,
          codeCache: store.codeCache,
          tabIndex: getTabIndex(rowIndex),
          registerRowRef,
          onRowFocus: handleRowFocus,
          onCopy: handleCopyCurrent,
          onCopyNext: handleCopyNext,
          editMode,
          selected: selection.has(entry.id),
          onToggleSelect: handleToggleSelect,
          onStartRename: handleStartRename,
          isRenaming,
          renameSlot: isRenaming ? renderRenameSlot(entry) : undefined,
          onOpenMenu: handleOpenRowMenu,
        };
        return dndEnabled ? (
          <SortableEntryRow key={key} dndEnabled={true} {...commonProps} />
        ) : (
          <EntryRow key={key} {...commonProps} />
        );
      })}
      {creatingFolder && (
        <div className={styles.createFolderRow} data-testid="create-folder-row">
          <InlineNameInput
            placeholder={newFolderPlaceholder}
            ariaLabel="新しいフォルダ名"
            suggestEnvTagEnabled={true}
            commitOnBlur={true}
            findDuplicateName={(val) => findDuplicateSiblingName(vault, currentFolderId, val)}
            onCommit={handleCommitCreateFolder}
            onCancel={handleCancelCreateFolder}
            testId="create-folder-input"
          />
        </div>
      )}
    </div>
  );

  function adjacentRow(id: NodeId) {
    const index = rows.findIndex((row) => row.id === id);
    for (const row of [rows[index + 1], rows[index - 1], ...rows]) {
      const element = row && getRowElement(row.key);
      if (element?.isConnected && row?.id !== id) return element;
    }
    return searchInputRef.current;
  }

  const shellContent = (
    <div className={styles.shell} ref={shellRef} data-browse>
      <div style={{ display: 'contents' }}>
        <Header
          breadcrumbs={breadcrumbs}
          canGoBack={currentFolderId !== ROOT_ID}
          searchQuery={searchQuery}
          isSearching={isSearching}
          editMode={editMode}
          searchInputRef={searchInputRef}
          browse={store.browse}
          actions={resolvedHeaderActions}
          onBack={handleGoUp}
          onNavigate={handleNavigate}
          onLock={handleLock}
          onSearchChange={handleSearchChange}
          crumbInvalidReasons={invalidDropTargets}
          hoveredInvalidCrumbId={hoveredInvalidCrumbId}
          draggingActive={activeDragId !== null}
        />

        <main className={styles.body}>
          {isSearching ? (
            <Search
              entryMeta={entryMeta}
              editMode={editMode}
              query={normalizedQuery}
              hits={searchHits}
              showNextWithin={showNextWithin}
              clock={store.clock}
              codeCache={store.codeCache}
              getTabIndex={getTabIndex}
              registerRowRef={registerRowRef}
              onRowFocus={handleRowFocus}
              onCopy={handleCopyCurrent}
              onCopyNext={handleCopyNext}
              onOpenMenu={handleOpenRowMenu}
              renamingId={renamingId}
              renderRenameSlot={renderRenameSlot}
            />
          ) : (
            <>
              {recentEntries.length > 0 && (
                <section className={styles.section} aria-label="最近使った">
                  <h2 className={styles.sectionHeading}>最近使った</h2>
                  <div className={styles.list} data-testid="recent-list">
                    {recentEntries.map((entry, idx) => {
                      const key = `recent:${entry.id}`;
                      const meta = entryMeta.get(entry.id);
                      const isRenaming = renamingRecent && renamingId === entry.id;
                      return (
                        <EntryRow
                          key={key}
                          rowKey={key}
                          rowIndex={idx}
                          entry={entry}
                          path={meta?.path ?? EMPTY_PATH}
                          pathText={meta?.pathText}
                          copyLabel={meta?.copyLabel}
                          envTag={meta?.envTag}
                          showPath={true}
                          isHighlighted={highlightedId === entry.id}
                          showNextWithin={showNextWithin}
                          clock={store.clock}
                          codeCache={store.codeCache}
                          tabIndex={getTabIndex(idx)}
                          registerRowRef={registerRowRef}
                          onRowFocus={handleRowFocus}
                          onCopy={handleCopyCurrent}
                          onCopyNext={handleCopyNext}
                          editMode={editMode}
                          showEditControls={false}
                          isRenaming={isRenaming}
                          renameSlot={isRenaming ? renderRenameSlot(entry) : undefined}
                          onOpenMenu={handleOpenRecentMenu}
                        />
                      );
                    })}
                  </div>
                </section>
              )}

              {folderChildren.length === 0 && !creatingFolder ? (
                <div className={styles.empty} role="status">
                  {currentFolderId === ROOT_ID && isVaultEmpty ? (
                    <>
                      <p className={styles.emptyTitle}>まだエントリがありません</p>
                      <p className={styles.emptyHint}>
                        「追加」または「QRを読み取る」から登録できます
                      </p>
                    </>
                  ) : (
                    <p className={styles.emptyTitle}>このフォルダは空です</p>
                  )}
                </div>
              ) : dndEnabled ? (
                <SortableContext items={orderedChildIds} strategy={verticalListSortingStrategy}>
                  {renderFolderList()}
                </SortableContext>
              ) : (
                renderFolderList()
              )}
            </>
          )}
        </main>

        {dndEnabled && selectedOrderedIds.length > 0 && (
          <SelectionActionBar
            count={selectedOrderedIds.length}
            canWrap={canWrapSelected}
            wrapDisabledReason={DEPTH_EXCEEDED_MESSAGE}
            onMove={() => setMoveTargetIds(selectedOrderedIds)}
            onWrap={() => setWrapDialogOpen(true)}
            onDelete={() => setDeleteTargetIds(selectedOrderedIds)}
            onClear={() => store.browse.getState().clearSelection()}
          />
        )}
      </div>
      {backupOpen && <Backup store={store} vault={vault} />}
      {exportId && <QrExport store={store} vault={vault} id={exportId} close={closeExport} />}
      <Toast browse={store.browse} onDismiss={() => scheduleFocusFallback([])} />

      {activeImportScreen === 'manual' && (
        <ManualInput
          browse={store.browse}
          vault={vault}
          openedAt={manualOpenedAt}
          qrFeedback={manualQrFeedback}
          fallback={() => searchInputRef.current}
          onClearQrFeedback={clearManualQrFeedback}
          onClose={() => store.browse.getState().closeManualImport()}
        />
      )}

      {activeImportScreen === 'bulk' && (
        <BulkImport
          store={store}
          vault={vault}
          onClose={() => store.browse.getState().closeBulkImport()}
        />
      )}

      {pendingImport && (
        <ImportDialog
          key={pendingImportSeq}
          store={store}
          request={pendingImport}
          fallback={() => searchInputRef.current}
        />
      )}

      {editingEntryId && (
        <EntryEdit
          store={store}
          entryId={editingEntryId}
          fallback={() => adjacentRow(editingEntryId)}
          onClose={() => setEditingEntryId(null)}
        />
      )}

      {moveTargetIds && moveTargetIds.length > 0 && (
        <FolderPicker
          store={store}
          initialFolderId={currentFolderId}
          placement={{ kind: 'nodes', ids: moveTargetIds }}
          onSelect={handleConfirmMove}
          onCancel={() => setMoveTargetIds(null)}
        />
      )}

      {wrapDialogOpen && selectedOrderedIds.length > 0 && (
        <WrapFolderDialog
          browse={store.browse}
          count={selectedOrderedIds.length}
          placeholder={newFolderPlaceholder}
          findDuplicateName={(val) =>
            findDuplicateSiblingName(vault, currentFolderId, val, new Set(selectedOrderedIds))
          }
          onConfirm={handleConfirmWrap}
          onCancel={() => setWrapDialogOpen(false)}
        />
      )}

      {deleteConfirmInfo && (
        <ConfirmDialog
          browse={store.browse}
          overlayId={DELETE_CONFIRM_OVERLAY_ID}
          title="ゴミ箱に移動"
          message={deleteConfirmInfo.message}
          confirmLabel="ゴミ箱に移動"
          danger={true}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteTargetIds(null)}
        />
      )}

      {rowMenu && vault.nodes[rowMenu.nodeId] && isOnTree(vault, rowMenu.nodeId) && (
        <RowMenu
          key={`${rowMenu.nodeId}:${rowMenu.recent ? 'recent' : 'list'}`}
          node={vault.nodes[rowMenu.nodeId]!}
          position={rowMenu.position}
          browse={store.browse}
          handlers={rowMenuHandlers}
          onClose={handleCloseRowMenu}
        />
      )}
    </div>
  );

  return (
    <>
      <div ref={setDndA11yContainer} aria-hidden={!dndEnabled ? 'true' : undefined} />
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        accessibility={dndAccessibility}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        {shellContent}

        <DragOverlay>
          {activeDragNode ? (
            <div className={styles.dragOverlay} data-testid="drag-overlay">
              <span>{activeDragNode.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}
