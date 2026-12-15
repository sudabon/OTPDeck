import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EnvTag, FolderNode, TreeNode } from '../../core/types';
import type { BrowseStore } from '../store';
import styles from './RowMenu.module.css';

export const ROW_MENU_OVERLAY_ID = 'row-menu';

export type RowMenuActionId =
  'rename' | 'move' | 'envTag' | 'dissolve' | 'editEntry' | 'delete' | string;

export interface RowMenuItemDef {
  id: RowMenuActionId;
  label: string;
  danger?: boolean;
  hasSubmenu?: boolean;
  onSelect: () => void;
}

export interface RowMenuActionHandlers {
  onRename: (node: TreeNode) => void;
  onMove: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
  onDissolveFolder: (folder: FolderNode) => void;
  onSetEnvTag: (folder: FolderNode, tag: EnvTag | undefined) => void;
  onEditEntry: (node: TreeNode) => void;
  /** 07 等がノード種別ごとに追加項目を差し込むための拡張ポイント */
  extraItems?: (node: TreeNode) => RowMenuItemDef[];
}

export const ENV_TAG_OPTIONS: ReadonlyArray<{ value: EnvTag | undefined; label: string }> = [
  { value: 'prod', label: 'prod' },
  { value: 'stg', label: 'stg' },
  { value: 'dev', label: 'dev' },
  { value: 'other', label: 'other' },
  { value: undefined, label: 'なし' },
];

export function buildRowMenuItems(
  node: TreeNode,
  handlers: RowMenuActionHandlers,
  onOpenEnvTagSubmenu: () => void,
): RowMenuItemDef[] {
  const extra = handlers.extraItems?.(node) ?? [];
  if (node.kind === 'folder') {
    return [
      { id: 'rename', label: '名前を変更', onSelect: () => handlers.onRename(node) },
      { id: 'move', label: '移動…', onSelect: () => handlers.onMove(node) },
      {
        id: 'envTag',
        label: '環境タグ',
        hasSubmenu: true,
        onSelect: onOpenEnvTagSubmenu,
      },
      {
        id: 'dissolve',
        label: 'フォルダを解除',
        onSelect: () => handlers.onDissolveFolder(node),
      },
      ...extra,
      {
        id: 'delete',
        label: '削除',
        danger: true,
        onSelect: () => handlers.onDelete(node),
      },
    ];
  }

  return [
    { id: 'rename', label: '名前を変更', onSelect: () => handlers.onRename(node) },
    { id: 'move', label: '移動…', onSelect: () => handlers.onMove(node) },
    { id: 'editEntry', label: '詳細を編集', onSelect: () => handlers.onEditEntry(node) },
    ...extra,
    {
      id: 'delete',
      label: '削除',
      danger: true,
      onSelect: () => handlers.onDelete(node),
    },
  ];
}

export interface RowMenuPosition {
  x: number;
  y: number;
}

export interface RowMenuProps {
  node: TreeNode;
  position: RowMenuPosition;
  browse: BrowseStore;
  handlers: RowMenuActionHandlers;
  onClose: () => void;
}

export function RowMenu({ node, position, browse, handlers, onClose }: RowMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [envTagOpen, setEnvTagOpen] = useState(false);
  const [coords, setCoords] = useState<RowMenuPosition>(position);

  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    browse.getState().pushOverlay({
      id: ROW_MENU_OVERLAY_ID,
      onClose: () => onCloseRef.current(),
    });
    return () => {
      browse.getState().removeOverlay(ROW_MENU_OVERLAY_ID);
    };
  }, [browse]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 400;
    const vh = window.innerHeight || 600;
    const margin = 8;
    const nextX = Math.max(margin, Math.min(position.x, vw - rect.width - margin));
    const nextY = Math.max(margin, Math.min(position.y, vh - rect.height - margin));
    setCoords({ x: nextX, y: nextY });
  }, [position, envTagOpen]);

  const focusableItems = useCallback((): HTMLButtonElement[] => {
    if (!menuRef.current) return [];
    return Array.from(
      menuRef.current.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"], [role="menuitemradio"]',
      ),
    );
  }, []);

  useEffect(() => {
    const items = focusableItems();
    items[0]?.focus();
  }, [envTagOpen, focusableItems]);

  const items = buildRowMenuItems(node, handlers, () => setEnvTagOpen(true));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = focusableItems();
    if (buttons.length === 0) return;
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const next = currentIndex < 0 ? 0 : (currentIndex + 1) % buttons.length;
      buttons[next]?.focus();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const prev = currentIndex <= 0 ? buttons.length - 1 : currentIndex - 1;
      buttons[prev]?.focus();
      return;
    }

    if (event.key === 'ArrowLeft' && envTagOpen) {
      event.preventDefault();
      event.stopPropagation();
      setEnvTagOpen(false);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      buttons[0]?.focus();
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      buttons[buttons.length - 1]?.focus();
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${node.name} のメニュー`}
      className={styles.menu}
      style={{ left: `${coords.x}px`, top: `${coords.y}px` }}
      data-testid="row-menu"
      onKeyDown={handleKeyDown}
    >
      {envTagOpen && node.kind === 'folder' ? (
        <>
          <button
            type="button"
            role="menuitem"
            className={styles.backItem}
            onClick={() => setEnvTagOpen(false)}
          >
            ← 環境タグ
          </button>
          <div className={styles.divider} role="separator" />
          {ENV_TAG_OPTIONS.map((opt) => {
            const isCurrent = node.envTag === opt.value;
            return (
              <button
                key={opt.label}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                className={isCurrent ? `${styles.item} ${styles.itemSelected}` : styles.item}
                onClick={() => {
                  onClose();
                  handlers.onSetEnvTag(node, opt.value);
                }}
              >
                <span className={styles.check} aria-hidden="true">
                  {isCurrent ? '✓' : ''}
                </span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </>
      ) : (
        items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            className={item.danger ? `${styles.item} ${styles.itemDanger}` : styles.item}
            onClick={() => {
              if (item.hasSubmenu) {
                item.onSelect();
              } else {
                onClose();
                item.onSelect();
              }
            }}
          >
            <span className={styles.itemLabel}>{item.label}</span>
            {item.hasSubmenu && (
              <span className={styles.submenuArrow} aria-hidden="true">
                &gt;
              </span>
            )}
          </button>
        ))
      )}
    </div>
  );
}
