import { IconButton } from './IconButton';
import {
  useId,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import type { EnvTag, FolderNode } from '../../core/types';
import { formatFolderOpenLabel } from '../format';
import type { RowMenuPosition } from './RowMenu';
import styles from './FolderRow.module.css';

export interface FolderRowProps {
  folder: FolderNode;
  envTag?: EnvTag;
  entryCount: number;
  tabIndex: number;
  buttonRef?: Ref<HTMLButtonElement>;
  onFocus?: () => void;
  onOpen: (folderId: string) => void;
  editMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (folderId: string, shiftKey: boolean) => void;
  onStartRename?: (folderId: string) => void;
  isRenaming?: boolean;
  renameSlot?: ReactNode;
  onOpenMenu?: (folder: FolderNode, position: RowMenuPosition) => void;
  rowRef?: Ref<HTMLDivElement>;
  rowStyle?: CSSProperties;
  dragHandleRef?: Ref<HTMLButtonElement>;
  dragHandleProps?: HTMLAttributes<HTMLButtonElement>;
  intoDropRef?: Ref<HTMLDivElement>;
  isDragging?: boolean;
  isDropTarget?: boolean;
  invalidDropReason?: string | null;
  showInvalidTooltip?: boolean;
}

const BADGE_CLASS: Record<EnvTag, string> = {
  prod: styles.badgeProd!,
  stg: styles.badgeStg!,
  dev: styles.badgeDev!,
  other: styles.badgeOther!,
};

export function FolderRow({
  folder,
  envTag,
  entryCount,
  tabIndex,
  buttonRef,
  onFocus,
  onOpen,
  editMode = false,
  selected = false,
  onToggleSelect,
  onStartRename,
  isRenaming = false,
  renameSlot,
  onOpenMenu,
  rowRef,
  rowStyle,
  dragHandleRef,
  dragHandleProps,
  intoDropRef,
  isDragging = false,
  isDropTarget = false,
  invalidDropReason = null,
  showInvalidTooltip = false,
}: FolderRowProps) {
  const descId = useId();
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const shiftRef = useRef(false);

  const description = envTag
    ? `環境タグ ${envTag}、配下のエントリ ${entryCount} 件`
    : `配下のエントリ ${entryCount} 件`;

  const openMenuAtAnchor = (event?: { clientX: number; clientY: number }) => {
    if (!onOpenMenu) return;
    if (event && (event.clientX !== 0 || event.clientY !== 0)) {
      onOpenMenu(folder, { x: event.clientX, y: event.clientY });
      return;
    }
    const rect = menuBtnRef.current?.getBoundingClientRect();
    onOpenMenu(folder, {
      x: rect ? rect.left : 16,
      y: rect ? rect.bottom + 4 : 16,
    });
  };

  const containerClass = [
    styles.container,
    selected ? styles.selected : '',
    isDragging ? styles.dragging : '',
    isDropTarget ? styles.dropTarget : '',
    invalidDropReason ? styles.invalidDrop : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={rowRef}
      style={rowStyle}
      className={containerClass}
      data-testid={`folder-row-${folder.id}`}
      data-selected={selected ? 'true' : undefined}
      data-invalid={invalidDropReason ? 'true' : undefined}
      data-drop-target={isDropTarget ? 'true' : undefined}
      onContextMenu={(event) => {
        if (!onOpenMenu || isRenaming) return;
        event.preventDefault();
        openMenuAtAnchor(event);
      }}
      onKeyDown={(event) => {
        if (!onOpenMenu || isRenaming) return;
        if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
          event.preventDefault();
          event.stopPropagation();
          openMenuAtAnchor();
        }
      }}
    >
      {editMode && (
        <input
          type="checkbox"
          className={styles.checkbox}
          aria-label={`${folder.name} を選択`}
          data-testid={`select-${folder.id}`}
          checked={selected}
          onClick={(event) => {
            event.stopPropagation();
            shiftRef.current = event.shiftKey;
          }}
          onChange={() => {
            const shift = shiftRef.current;
            shiftRef.current = false;
            onToggleSelect?.(folder.id, shift);
          }}
        />
      )}

      {editMode && (
        <IconButton
          ref={dragHandleRef}
          type="button"
          className={styles.dragHandle}
          label={`${folder.name} をドラッグして移動`}
          data-testid={`drag-handle-${folder.id}`}
          {...dragHandleProps}
        >
          <span aria-hidden="true">⋮⋮</span>
        </IconButton>
      )}

      {isRenaming && renameSlot ? (
        <div className={styles.renameSlot}>{renameSlot}</div>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className={editMode ? `${styles.row} ${styles.rowEditMode}` : styles.row}
          tabIndex={tabIndex}
          aria-label={editMode ? folder.name : formatFolderOpenLabel(folder.name)}
          aria-describedby={descId}
          onFocus={onFocus}
          onClick={editMode ? undefined : () => onOpen(folder.id)}
          onDoubleClick={editMode ? () => onStartRename?.(folder.id) : undefined}
        >
          <span className={styles.icon} aria-hidden="true">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
            </svg>
          </span>
          <span className={styles.name} data-testid="folder-name">
            {folder.name}
          </span>
          {envTag && (
            <span
              className={`${styles.badge} ${BADGE_CLASS[envTag]}`}
              data-testid="env-badge"
              data-env-tag={envTag}
            >
              {envTag}
            </span>
          )}
          <span className={styles.count} data-testid="entry-count" aria-hidden="true">
            {entryCount}
          </span>
          {!editMode && (
            <span className={styles.chevron} aria-hidden="true">
              &gt;
            </span>
          )}
          <span id={descId} className={styles.srOnly}>
            {description}
          </span>
        </button>
      )}

      {onOpenMenu && !isRenaming && (
        <IconButton
          ref={menuBtnRef}
          type="button"
          className={styles.menuButton}
          label={`${folder.name} のメニュー`}
          aria-haspopup="menu"
          data-testid={`row-menu-button-${folder.id}`}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onOpenMenu(folder, { x: rect.left, y: rect.bottom + 4 });
          }}
        >
          …
        </IconButton>
      )}

      {editMode && !isRenaming && (
        <IconButton
          type="button"
          className={styles.chevronButton}
          label={formatFolderOpenLabel(folder.name)}
          data-testid={`folder-open-${folder.id}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(folder.id);
          }}
        >
          &gt;
        </IconButton>
      )}

      {intoDropRef && (
        <div
          ref={intoDropRef}
          className={styles.intoDropZone}
          data-testid={`into-drop-${folder.id}`}
          aria-hidden="true"
        />
      )}

      {showInvalidTooltip && invalidDropReason && (
        <div role="tooltip" className={styles.invalidTooltip} data-testid="invalid-drop-tooltip">
          {invalidDropReason}
        </div>
      )}
    </div>
  );
}
