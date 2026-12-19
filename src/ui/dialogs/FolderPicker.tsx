import { Modal } from './Modal';
import { IconButton } from '../components/IconButton';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { suggestEnvTag } from '../../core/envTag';
import {
  buildFolderTree,
  canCreateChildFolder,
  getAncestorFolderIds,
  getFolderAvailability,
  hasDuplicateSiblingFolder,
  type FolderTreeItem,
  type Placement,
} from '../../core/folderPicker';
import { createFolder, isOnTree } from '../../core/tree';
import { ROOT_ID, type NodeId } from '../../core/types';
import { logger } from '../../logging/logger';
import { LockedError } from '../../storage/vaultRepo';
import { CYCLE_REASON, DEPTH_EXCEEDED_REASON, DUPLICATE_FOLDER_WARNING } from '../importMessages';
import type { PanelStore } from '../store';
import styles from './FolderPicker.module.css';

export const FOLDER_PICKER_OVERLAY_ID = 'folder-picker';

export interface FolderPickerProps {
  store: PanelStore;
  initialFolderId: NodeId;
  placement: Placement;
  fallback?: () => HTMLElement | null;
  onSelect: (folderId: NodeId) => void;
  onCancel: () => void;
}

export function FolderPicker({
  store,
  initialFolderId,
  placement,
  fallback,
  onSelect,
  onCancel,
}: FolderPickerProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const vault = snapshot.vault;

  const resolvedInitial = useMemo<NodeId>(() => {
    if (!vault) return ROOT_ID;
    const node = vault.nodes[initialFolderId];
    return node && node.kind === 'folder' && isOnTree(vault, initialFolderId)
      ? initialFolderId
      : ROOT_ID;
  }, [vault, initialFolderId]);

  const [selectedId, setSelectedId] = useState<NodeId>(resolvedInitial);
  const [expandedIds, setExpandedIds] = useState<Set<NodeId>>(() => {
    if (!vault) return new Set([ROOT_ID]);
    return new Set([ROOT_ID, ...getAncestorFolderIds(vault, resolvedInitial)]);
  });
  const [disabledNotice, setDisabledNotice] = useState<{
    folderId: NodeId;
    message: string;
  } | null>(null);

  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [savingFolder, setSavingFolder] = useState(false);
  const newNameInputRef = useRef<HTMLInputElement | null>(null);

  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    store.browse.getState().pushOverlay({
      id: FOLDER_PICKER_OVERLAY_ID,
      onClose: () => onCancelRef.current(),
    });
    return () => {
      store.browse.getState().removeOverlay(FOLDER_PICKER_OVERLAY_ID);
    };
  }, [store]);

  useEffect(() => {
    if (creating) {
      newNameInputRef.current?.focus();
    }
  }, [creating]);

  const tree = useMemo(() => (vault ? buildFolderTree(vault) : null), [vault]);

  const toggleExpand = useCallback((folderId: NodeId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  if (!vault || !tree) return null;

  const selectedAvailability = getFolderAvailability(vault, selectedId, placement);
  const canSubmit = selectedAvailability.allowed;
  const trimmedNewName = newFolderName.trim();
  const isDuplicateName =
    creating &&
    trimmedNewName.length > 0 &&
    hasDuplicateSiblingFolder(vault, selectedId, trimmedNewName);

  const handleStartCreate = () => {
    if (!canCreateChildFolder(vault, selectedId)) {
      setCreateError(DEPTH_EXCEEDED_REASON);
      setCreating(false);
      return;
    }
    setCreateError(null);
    setNewFolderName('');
    setCreating(true);
  };

  const handleCreateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (trimmedNewName.length === 0 || savingFolder) return;
    if (!canCreateChildFolder(vault, selectedId)) {
      setCreateError(DEPTH_EXCEEDED_REASON);
      return;
    }

    setSavingFolder(true);
    setCreateError(null);
    try {
      let createdId: NodeId | null = null;
      const result = await store.repo.mutate((currentVault) => {
        const id = globalThis.crypto.randomUUID();
        const created = createFolder(
          currentVault,
          selectedId,
          trimmedNewName,
          undefined,
          suggestEnvTag(trimmedNewName),
          { genId: () => id },
        );
        if (created.ok) {
          createdId = id;
        }
        return created;
      });

      if (!result.ok) {
        if (result.error.code === 'DEPTH_EXCEEDED') {
          setCreateError(DEPTH_EXCEEDED_REASON);
        } else {
          setCreateError('フォルダを作成できませんでした');
        }
        return;
      }

      if (createdId) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(selectedId);
          return next;
        });
        setSelectedId(createdId);
      }
      setCreating(false);
      setNewFolderName('');
    } catch (error) {
      if (error instanceof LockedError) return;
      logger.error(error);
      setCreateError('フォルダを作成できませんでした');
    } finally {
      setSavingFolder(false);
    }
  };

  const renderNode = (item: FolderTreeItem) => {
    const isExpanded = expandedIds.has(item.id);
    const hasChildren = item.children.length > 0;
    const isSelected = selectedId === item.id;
    const availability = getFolderAvailability(vault, item.id, placement);
    const reasonText = !availability.allowed
      ? availability.reasonCode === 'DEPTH_EXCEEDED'
        ? DEPTH_EXCEEDED_REASON
        : CYCLE_REASON
      : null;
    const showReason = disabledNotice?.folderId === item.id && reasonText !== null;

    return (
      <li key={item.id} className={styles.treeNode}>
        <div
          className={[
            styles.row,
            isSelected ? styles.rowSelected : '',
            !availability.allowed ? styles.rowDisabled : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{ paddingLeft: `${item.depth * 16 + 6}px` }}
        >
          {hasChildren ? (
            <IconButton
              type="button"
              className={styles.expandButton}
              label={isExpanded ? `${item.name} を折りたたむ` : `${item.name} を展開`}
              aria-expanded={isExpanded}
              onClick={() => toggleExpand(item.id)}
            >
              {isExpanded ? '▾' : '▸'}
            </IconButton>
          ) : (
            <span className={styles.expandSpacer} aria-hidden="true" />
          )}

          <button
            type="button"
            className={styles.folderButton}
            aria-current={isSelected ? 'true' : undefined}
            aria-disabled={availability.allowed ? undefined : 'true'}
            data-testid={`folder-picker-item-${item.id}`}
            onFocus={() => {
              if (!availability.allowed && reasonText) {
                setDisabledNotice({ folderId: item.id, message: reasonText });
              }
            }}
            onClick={() => {
              if (!availability.allowed && reasonText) {
                setDisabledNotice({ folderId: item.id, message: reasonText });
                return;
              }
              setDisabledNotice(null);
              setCreateError(null);
              setSelectedId(item.id);
            }}
          >
            {item.name}
          </button>
        </div>

        {showReason && (
          <p
            className={styles.disabledReason}
            role="status"
            style={{ paddingLeft: `${item.depth * 16 + 28}px` }}
          >
            {disabledNotice.message}
          </p>
        )}

        {hasChildren && isExpanded && (
          <ul className={styles.treeList}>{item.children.map((child) => renderNode(child))}</ul>
        )}
      </li>
    );
  };

  return (
    <Modal
      browse={store.browse}
      className={styles.backdrop}
      label="フォルダを選択"
      fallback={fallback}
    >
      <div className={styles.dialog}>
        <header className={styles.header}>
          <h2 className={styles.title}>フォルダを選択</h2>
          <IconButton label="閉じる" className="modalClose" onClick={onCancel}>
            ×
          </IconButton>
        </header>

        <div className={styles.body}>
          <ul className={styles.treeList} data-testid="folder-picker-tree">
            {renderNode(tree)}
          </ul>

          <div className={styles.createArea}>
            {!creating ? (
              <button type="button" className={styles.newFolderButton} onClick={handleStartCreate}>
                + 新しいフォルダ
              </button>
            ) : (
              <form className={styles.createForm} onSubmit={handleCreateSubmit}>
                <label className={styles.createLabel} htmlFor="folder-picker-new-name">
                  新しいフォルダ名
                </label>
                <input
                  ref={newNameInputRef}
                  id="folder-picker-new-name"
                  type="text"
                  className={styles.createInput}
                  value={newFolderName}
                  placeholder="フォルダ名を入力"
                  onChange={(event) => setNewFolderName(event.target.value)}
                />
                {isDuplicateName && (
                  <p className={styles.warning} role="status">
                    {DUPLICATE_FOLDER_WARNING}
                  </p>
                )}
                <div className={styles.createActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setCreating(false);
                      setNewFolderName('');
                      setCreateError(null);
                    }}
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={trimmedNewName.length === 0 || savingFolder}
                  >
                    作成
                  </button>
                </div>
              </form>
            )}

            {createError && (
              <p className={styles.error} role="alert">
                {createError}
              </p>
            )}
          </div>
        </div>

        <footer className={styles.footer}>
          <button type="button" className={styles.secondaryButton} onClick={onCancel}>
            キャンセル
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={!canSubmit}
            onClick={() => onSelect(selectedId)}
          >
            選択
          </button>
        </footer>
      </div>
    </Modal>
  );
}
