import { IconButton } from '../components/IconButton';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatActiveFolderPath, getTrashItems, type TrashItem } from '../../core/trashView';
import { purge, restore } from '../../core/tree';
import type { NodeId, Vault } from '../../core/types';
import { Toast } from '../components/Toast';
import { isFocusLost, useInitialFocus } from '../focus';
import { PasswordPromptDialog } from '../dialogs/PasswordPromptDialog';
import { runEdit } from '../edit/editActions';
import {
  PERMANENT_DELETE_WARNING,
  formatEmptyTrashTargetDescription,
  formatPurgeTargetDescription,
  formatRestoreToastMessage,
  type EditError,
} from '../edit/messages';
import { sameNodeIgnoringUsage } from '../edit/undoSnapshot';
import type { PanelStore } from '../store';
import styles from './Trash.module.css';

export interface TrashProps {
  store: PanelStore;
  onBack: () => void;
}

type PendingPermanentAction = { vault: Vault } & (
  { kind: 'purge'; item: TrashItem } | { kind: 'empty'; ids: NodeId[] }
);

function sameSubtree(before: Vault, current: Vault, id: NodeId): boolean {
  const a = before.nodes[id];
  const b = current.nodes[id];
  if (!a || !b || !sameNodeIgnoringUsage(a, b)) return false;
  return a.kind === 'entry' || a.children.every((child) => sameSubtree(before, current, child));
}

function formatDeletedAt(timestamp: number | undefined): string {
  if (timestamp === undefined) return '';
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Trash({ store, onBack }: TrashProps) {
  const screenRef = useInitialFocus<HTMLDivElement>();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const vault = snapshot.vault;
  const [pendingAction, setPendingAction] = useState<PendingPermanentAction | null>(null);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const rowButtonRefs = useRef<Map<NodeId, HTMLButtonElement | null>>(new Map());
  const pendingFocusIdsRef = useRef<NodeId[] | null>(null);
  const [focusTick, setFocusTick] = useState(0);

  const items = useMemo(() => (vault ? getTrashItems(vault) : []), [vault]);

  useLayoutEffect(() => {
    const candidates = pendingFocusIdsRef.current;
    if (candidates === null || pendingAction !== null) return;
    pendingFocusIdsRef.current = null;
    if (!isFocusLost()) return;
    for (const id of candidates) {
      const el = rowButtonRefs.current.get(id);
      if (el?.isConnected) {
        el.focus();
        return;
      }
    }
    for (const item of items) {
      const el = rowButtonRefs.current.get(item.node.id);
      if (el?.isConnected) {
        el.focus();
        return;
      }
    }
    backButtonRef.current?.focus();
  }, [focusTick, items, pendingAction]);

  if (!vault) return null;

  const neighborIds = (targetId: NodeId): NodeId[] => {
    const idx = items.findIndex((i) => i.node.id === targetId);
    if (idx < 0) return [];
    const next = items[idx + 1]?.node.id;
    const prev = items[idx - 1]?.node.id;
    return [next, prev].filter((id): id is NodeId => id !== undefined);
  };

  const scheduleFocusFallback = (ids: NodeId[]) => {
    pendingFocusIdsRef.current = ids;
    setFocusTick((n) => n + 1);
  };

  const handleRestore = (item: TrashItem) => {
    const candidates = neighborIds(item.node.id);
    void runEdit(store, 'restore', (v) => restore(v, [item.node.id]), {
      message: (nextVault, beforeVault) => {
        const origFrom = beforeVault.nodes[item.node.id]?.deletedFrom;
        const restoredNode = nextVault.nodes[item.node.id];
        const restoredToOriginal =
          restoredNode !== undefined &&
          origFrom !== undefined &&
          restoredNode.parentId === origFrom;
        const resolvedPath =
          origFrom !== undefined
            ? (formatActiveFolderPath(nextVault, origFrom) ?? 'ホーム')
            : 'ホーム';
        return formatRestoreToastMessage(item.node.name, restoredToOriginal, resolvedPath);
      },
    }).then(() => {
      scheduleFocusFallback(candidates);
    });
  };

  const handleConfirmPermanent = async () => {
    if (!pendingAction) return;
    const action = pendingAction;
    const candidates = action.kind === 'purge' ? neighborIds(action.item.node.id) : [];
    setPendingAction(null);
    await runEdit<EditError>(
      store,
      action.kind === 'purge' ? 'purge' : 'emptyTrash',
      (v) => {
        // 確認後にゴミ箱へ移した項目や、復元された項目は対象外。
        const ids = action.kind === 'purge' ? [action.item.node.id] : action.ids;
        const remaining = ids.filter((id) => v.nodes[id]?.deletedAt !== undefined);
        if (remaining.length === 0) return { ok: false, error: { code: 'NOT_FOUND' } };
        if (remaining.some((id) => !sameSubtree(action.vault, v, id))) {
          return { ok: false, error: { code: 'OUTDATED' } };
        }
        return purge(v, remaining);
      },
      { undoable: false },
    );
    scheduleFocusFallback(candidates);
  };

  return (
    <div ref={screenRef} className={styles.shell} data-testid="trash-screen">
      <header className={styles.header}>
        <IconButton
          ref={backButtonRef}
          type="button"
          className={styles.backButton}
          label="戻る"
          onClick={onBack}
        >
          ←
        </IconButton>
        <h1 className={styles.title}>ゴミ箱</h1>
        <button
          type="button"
          className={styles.emptyButton}
          disabled={items.length === 0}
          onClick={() =>
            setPendingAction({ kind: 'empty', vault, ids: items.map((item) => item.node.id) })
          }
        >
          ゴミ箱を空にする
        </button>
      </header>

      <main className={styles.body}>
        {items.length === 0 ? (
          <div className={styles.empty} role="status" data-testid="trash-empty">
            ゴミ箱は空です
          </div>
        ) : (
          <ul className={styles.list} data-testid="trash-list">
            {items.map((item) => (
              <li
                key={item.node.id}
                className={styles.row}
                data-testid={`trash-row-${item.node.id}`}
              >
                <div className={styles.info}>
                  <div className={styles.nameRow}>
                    <span className={styles.kindBadge}>
                      {item.node.kind === 'folder' ? 'フォルダ' : 'エントリ'}
                    </span>
                    <span className={styles.name} data-testid="trash-item-name">
                      {item.node.name}
                    </span>
                  </div>
                  <div className={styles.meta} data-testid="trash-item-path">
                    {item.originalPath}
                  </div>
                  <div className={styles.subMeta}>
                    <span data-testid="trash-item-date">
                      {formatDeletedAt(item.node.deletedAt)}
                    </span>
                    {item.node.kind === 'folder' && (
                      <span data-testid="trash-item-count">
                        配下のエントリ {item.entryCount} 件
                      </span>
                    )}
                  </div>
                </div>
                <div className={styles.actions}>
                  <button
                    ref={(el) => {
                      if (el) rowButtonRefs.current.set(item.node.id, el);
                      else rowButtonRefs.current.delete(item.node.id);
                    }}
                    type="button"
                    className={styles.restoreButton}
                    onClick={() => handleRestore(item)}
                  >
                    復元
                  </button>
                  <button
                    type="button"
                    className={styles.purgeButton}
                    onClick={() => setPendingAction({ kind: 'purge', vault, item })}
                  >
                    完全削除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      <Toast browse={store.browse} onDismiss={() => scheduleFocusFallback([])} />

      {pendingAction && (
        <PasswordPromptDialog
          browse={store.browse}
          title={pendingAction.kind === 'purge' ? '完全削除' : 'ゴミ箱を空にする'}
          targetDescription={
            pendingAction.kind === 'purge'
              ? formatPurgeTargetDescription(pendingAction.item.node.name)
              : formatEmptyTrashTargetDescription(pendingAction.ids.length)
          }
          warningMessage={PERMANENT_DELETE_WARNING}
          confirmLabel={pendingAction.kind === 'purge' ? '完全削除' : 'ゴミ箱を空にする'}
          verifyPassword={store.verifyPassword}
          onConfirm={handleConfirmPermanent}
          onCancel={() => setPendingAction(null)}
        />
      )}
    </div>
  );
}
