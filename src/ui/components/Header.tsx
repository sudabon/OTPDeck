import { IconButton } from './IconButton';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { NodeId } from '../../core/types';
import type { BrowseStore } from '../store';
import { Breadcrumb, type BreadcrumbItem } from './Breadcrumb';
import styles from './Header.module.css';

export interface AddMenuHandlers {
  onManualAdd: () => void;
  onBulkImport: () => void;
  onCreateFolder?: () => void;
  canCreateFolder?: boolean;
  createFolderDisabledReason?: string;
}

export interface HeaderMenuHandlers {
  onOpenTrash: () => void;
  onSettings?: () => void;
  onBackup?: () => void;
}

export interface HeaderActionHandlers {
  onQrCapture?: () => void;
  onAdd?: () => void;
  addMenu?: AddMenuHandlers;
  onToggleEditMode?: () => void;
  onOpenMenu?: () => void;
  headerMenu?: HeaderMenuHandlers;
}

interface ActionButtonDef {
  id: string;
  label: string;
  onClick?: () => void;
  icon: ReactNode;
}

export interface HeaderProps {
  breadcrumbs: readonly BreadcrumbItem[];
  canGoBack: boolean;
  searchQuery: string;
  isSearching: boolean;
  editMode?: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  browse: BrowseStore;
  actions?: HeaderActionHandlers;
  onBack: () => void;
  onNavigate: (folderId: NodeId) => void;
  onLock: () => void;
  onSearchChange: (value: string) => void;
  /** DnD 中にパンくず各要素へドロップ可否情報を渡すための props */
  crumbInvalidReasons?: ReadonlyMap<NodeId, string>;
  hoveredInvalidCrumbId?: NodeId | null;
  draggingActive?: boolean;
}

const COMING_SOON_TITLE = 'この機能は準備中です';
const ADD_MENU_OVERLAY_ID = 'add-menu';
const HEADER_MENU_OVERLAY_ID = 'header-menu';

function restoreMenuFocus() {
  const trigger = document.activeElement?.closest('[role="menu"]')?.previousElementSibling;
  if (trigger instanceof HTMLButtonElement) trigger.focus();
}

function navigateMenu(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not([aria-disabled="true"]):not(:disabled)',
    ),
  );
  if (!items.length) return;
  event.preventDefault();
  event.stopPropagation();
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === 'ArrowDown'
      ? (index + 1) % items.length
      : index <= 0
        ? items.length - 1
        : index - 1;
  items[next]?.focus();
}

const BACK_ICON = (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15 18l-6-6 6-6" />
  </svg>
);

const LOCK_ICON = (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="5" y="10" width="14" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2" />
  </svg>
);

const QR_ICON = (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="7" height="7" />
    <rect x="14" y="3" width="7" height="7" />
    <rect x="3" y="14" width="7" height="7" />
    <path d="M14 14h3v3h-3zM20 14v3M14 20h6" />
  </svg>
);

const ADD_ICON = (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const EDIT_ICON = (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);

const MENU_ICON = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <circle cx="12" cy="5" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="12" cy="19" r="1.8" />
  </svg>
);

export function Header({
  breadcrumbs,
  canGoBack,
  searchQuery,
  isSearching,
  editMode = false,
  searchInputRef,
  browse,
  actions,
  onBack,
  onNavigate,
  onLock,
  onSearchChange,
  crumbInvalidReasons,
  hoveredInvalidCrumbId,
  draggingActive = false,
}: HeaderProps) {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const addMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const headerMenuContainerRef = useRef<HTMLDivElement | null>(null);

  const closeAddMenu = useCallback(() => {
    restoreMenuFocus();
    setAddMenuOpen(false);
    browse.getState().removeOverlay(ADD_MENU_OVERLAY_ID);
  }, [browse]);

  const toggleAddMenu = useCallback(() => {
    if (addMenuOpen) {
      closeAddMenu();
    } else {
      setAddMenuOpen(true);
      browse.getState().pushOverlay({
        id: ADD_MENU_OVERLAY_ID,
        onClose: closeAddMenu,
      });
    }
  }, [addMenuOpen, browse, closeAddMenu]);

  const closeHeaderMenu = useCallback(() => {
    restoreMenuFocus();
    setHeaderMenuOpen(false);
    browse.getState().removeOverlay(HEADER_MENU_OVERLAY_ID);
  }, [browse]);

  const toggleHeaderMenu = useCallback(() => {
    if (headerMenuOpen) {
      closeHeaderMenu();
    } else {
      setHeaderMenuOpen(true);
      browse.getState().pushOverlay({
        id: HEADER_MENU_OVERLAY_ID,
        onClose: closeHeaderMenu,
      });
    }
  }, [headerMenuOpen, browse, closeHeaderMenu]);

  useEffect(() => {
    return () => {
      browse.getState().removeOverlay(ADD_MENU_OVERLAY_ID);
      browse.getState().removeOverlay(HEADER_MENU_OVERLAY_ID);
    };
  }, [browse]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (
        addMenuContainerRef.current &&
        !addMenuContainerRef.current.contains(event.target as Node)
      ) {
        closeAddMenu();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [addMenuOpen, closeAddMenu]);

  useEffect(() => {
    if (!headerMenuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (
        headerMenuContainerRef.current &&
        !headerMenuContainerRef.current.contains(event.target as Node)
      ) {
        closeHeaderMenu();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [headerMenuOpen, closeHeaderMenu]);

  const hasAddMenu = Boolean(actions?.addMenu);
  const handleAddClick = hasAddMenu ? toggleAddMenu : actions?.onAdd;

  const hasHeaderMenu = Boolean(actions?.headerMenu);
  const handleMenuClick = hasHeaderMenu ? toggleHeaderMenu : actions?.onOpenMenu;

  const actionButtons: ActionButtonDef[] = [
    { id: 'qr-capture', label: 'QRを読み取る', onClick: actions?.onQrCapture, icon: QR_ICON },
    { id: 'add', label: '追加', onClick: handleAddClick, icon: ADD_ICON },
    { id: 'edit-mode', label: '編集モード', onClick: actions?.onToggleEditMode, icon: EDIT_ICON },
    { id: 'menu', label: 'メニュー', onClick: handleMenuClick, icon: MENU_ICON },
  ];

  return (
    <header className={styles.header}>
      <div className={styles.row}>
        <IconButton
          type="button"
          className={styles.iconButton}
          label="戻る"
          disabled={!canGoBack}
          onClick={onBack}
        >
          {BACK_ICON}
        </IconButton>

        <Breadcrumb
          items={breadcrumbs}
          isSearching={isSearching}
          browse={browse}
          onNavigate={onNavigate}
          crumbInvalidReasons={crumbInvalidReasons}
          hoveredInvalidCrumbId={hoveredInvalidCrumbId}
          draggingActive={draggingActive}
        />

        <IconButton type="button" className={styles.iconButton} label="ロック" onClick={onLock}>
          {LOCK_ICON}
        </IconButton>
      </div>

      <div className={styles.row}>
        <input
          ref={searchInputRef}
          type="search"
          className={styles.searchInput}
          aria-label="検索"
          placeholder="検索 (/)..."
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
        />

        <div className={styles.actions} data-testid="header-actions">
          {actionButtons.map((btn) => {
            const isAvailable = typeof btn.onClick === 'function';
            if (btn.id === 'add' && hasAddMenu && actions?.addMenu) {
              const menu = actions.addMenu;
              const folderEnabled = menu.canCreateFolder ?? true;
              return (
                <div
                  key={btn.id}
                  ref={addMenuContainerRef}
                  className={styles.menuAnchor}
                  onKeyDown={navigateMenu}
                >
                  <IconButton
                    type="button"
                    className={styles.iconButton}
                    label={btn.label}
                    aria-haspopup="menu"
                    aria-expanded={addMenuOpen}
                    onClick={btn.onClick}
                  >
                    {btn.icon}
                  </IconButton>
                  {addMenuOpen && (
                    <div role="menu" className={styles.popover} aria-label="追加メニュー">
                      {menu.onCreateFolder && (
                        <button
                          type="button"
                          role="menuitem"
                          className={
                            folderEnabled
                              ? styles.popoverItem
                              : `${styles.popoverItem} ${styles.popoverItemDisabled}`
                          }
                          aria-disabled={folderEnabled ? undefined : 'true'}
                          onClick={() => {
                            if (!folderEnabled) return;
                            closeAddMenu();
                            menu.onCreateFolder?.();
                          }}
                        >
                          <span>フォルダ</span>
                          {!folderEnabled && menu.createFolderDisabledReason && (
                            <span className={styles.popoverReason}>
                              {menu.createFolderDisabledReason}
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.popoverItem}
                        onClick={() => {
                          closeAddMenu();
                          menu.onManualAdd();
                        }}
                      >
                        手動で追加
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.popoverItem}
                        onClick={() => {
                          closeAddMenu();
                          menu.onBulkImport();
                        }}
                      >
                        一括取り込み
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            if (btn.id === 'menu' && hasHeaderMenu && actions?.headerMenu) {
              const headerMenu = actions.headerMenu;
              return (
                <div
                  key={btn.id}
                  ref={headerMenuContainerRef}
                  className={styles.menuAnchor}
                  onKeyDown={navigateMenu}
                >
                  <IconButton
                    type="button"
                    className={styles.iconButton}
                    label={btn.label}
                    aria-haspopup="menu"
                    aria-expanded={headerMenuOpen}
                    onClick={btn.onClick}
                  >
                    {btn.icon}
                  </IconButton>
                  {headerMenuOpen && (
                    <div role="menu" className={styles.popover} aria-label="メニュー">
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.popoverItem}
                        onClick={() => {
                          closeHeaderMenu();
                          headerMenu.onOpenTrash();
                        }}
                      >
                        ゴミ箱
                      </button>
                      {headerMenu.onSettings && (
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.popoverItem}
                          onClick={() => {
                            closeHeaderMenu();
                            headerMenu.onSettings?.();
                          }}
                        >
                          設定
                        </button>
                      )}
                      {headerMenu.onBackup && (
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.popoverItem}
                          onClick={() => {
                            closeHeaderMenu();
                            headerMenu.onBackup?.();
                          }}
                        >
                          バックアップ
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            }

            if (btn.id === 'edit-mode') {
              return (
                <IconButton
                  key={btn.id}
                  type="button"
                  className={
                    editMode ? `${styles.iconButton} ${styles.iconButtonActive}` : styles.iconButton
                  }
                  label={btn.label}
                  pressed={isAvailable ? editMode : undefined}
                  aria-disabled={isAvailable ? undefined : 'true'}
                  title={isAvailable ? btn.label : COMING_SOON_TITLE}
                  onClick={isAvailable ? btn.onClick : undefined}
                >
                  {btn.icon}
                </IconButton>
              );
            }

            return (
              <IconButton
                key={btn.id}
                type="button"
                className={styles.iconButton}
                label={btn.label}
                aria-disabled={isAvailable ? undefined : 'true'}
                title={isAvailable ? btn.label : COMING_SOON_TITLE}
                onClick={isAvailable ? btn.onClick : undefined}
              >
                {btn.icon}
              </IconButton>
            );
          })}
        </div>
      </div>
    </header>
  );
}
