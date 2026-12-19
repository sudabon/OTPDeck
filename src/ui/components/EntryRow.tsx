import { IconButton } from './IconButton';
import { memo, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import type { EntryNode, EnvTag } from '../../core/types';
import type { ClockStore } from '../clock';
import type { CodeCache } from '../codeCache';
import { formatEntryCopyLabel, formatPath } from '../format';
import { CodeDisplay, renderCodeDisplay } from './CodeDisplay';
import { renderHighlightedText } from './HighlightedText';
import type { RowMenuPosition } from './RowMenu';
import styles from './EntryRow.module.css';

export interface EntryRowProps {
  rowKey: string;
  rowIndex: number;
  entry: EntryNode;
  path: readonly string[];
  pathText?: string;
  metaText?: string;
  copyLabel?: string;
  envTag?: EnvTag;
  showPath?: boolean;
  isHighlighted?: boolean;
  highlightTokens?: readonly string[];
  showNextWithin: number;
  clock: ClockStore;
  nowMs?: number;
  codeCache: CodeCache;
  tabIndex: number;
  registerRowRef: (key: string, el: HTMLButtonElement | null) => void;
  onRowFocus: (index: number) => void;
  onCopy: (entryId: string) => void;
  onCopyNext: (entryId: string) => void;
  editMode?: boolean;
  showEditControls?: boolean;
  selected?: boolean;
  onToggleSelect?: (entryId: string, shiftKey: boolean) => void;
  onStartRename?: (entryId: string) => void;
  isRenaming?: boolean;
  renameSlot?: ReactNode;
  onOpenMenu?: (entry: EntryNode, position: RowMenuPosition) => void;
  rowRef?: Ref<HTMLDivElement>;
  rowStyle?: CSSProperties;
  dragHandleRef?: Ref<HTMLButtonElement>;
  dragHandleProps?: HTMLAttributes<HTMLButtonElement>;
  isDragging?: boolean;
}

const NOOP = () => {};
let lastEntryCheckboxShift = false;

function openMenuAtAnchor(
  entry: EntryNode,
  onOpenMenu: ((entry: EntryNode, position: RowMenuPosition) => void) | undefined,
  container: HTMLDivElement,
  event?: { clientX: number; clientY: number },
) {
  if (!onOpenMenu) return;
  if (event && (event.clientX !== 0 || event.clientY !== 0)) {
    onOpenMenu(entry, { x: event.clientX, y: event.clientY });
    return;
  }
  const menuBtn = container.querySelector<HTMLButtonElement>(
    `[data-testid="row-menu-button-${entry.id}"]`,
  );
  const rect = menuBtn?.getBoundingClientRect() ?? container.getBoundingClientRect();
  onOpenMenu(entry, {
    x: rect.left,
    y: rect.bottom + 4,
  });
}

export function renderEntryRow(
  {
    rowKey,
    rowIndex,
    entry,
    path,
    pathText: precomputedPathText,
    metaText: precomputedMetaText,
    copyLabel: precomputedCopyLabel,
    envTag,
    showPath = false,
    isHighlighted = false,
    highlightTokens,
    showNextWithin,
    clock,
    nowMs,
    codeCache,
    tabIndex,
    registerRowRef,
    onRowFocus,
    onCopy,
    onCopyNext,
    editMode = false,
    showEditControls = editMode,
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
    isDragging = false,
  }: EntryRowProps,
  elementKey?: string,
) {
  const isProd = envTag === 'prod';
  const metaText =
    precomputedMetaText !== undefined
      ? precomputedMetaText
      : entry.account && entry.issuer
        ? `${entry.account} · ${entry.issuer}`
        : entry.account || entry.issuer || '';
  const pathText = showPath && path.length > 0 ? (precomputedPathText ?? formatPath(path)) : '';
  const ariaLabel = precomputedCopyLabel ?? formatEntryCopyLabel(path, entry.name);

  let containerClass = styles.container!;
  if (isProd) containerClass += ` ${styles.prod}`;
  if (isHighlighted) containerClass += ` ${styles.highlighted}`;
  if (selected) containerClass += ` ${styles.selected}`;
  if (isDragging) containerClass += ` ${styles.dragging}`;
  if (showEditControls) containerClass += ` ${styles.editMode}`;

  const canCopyClick = !editMode && !isRenaming;

  return (
    <div
      key={elementKey}
      ref={rowRef}
      style={rowStyle}
      className={containerClass}
      data-testid={`entry-row-${entry.id}`}
      data-prod={isProd ? 'true' : 'false'}
      data-highlighted={isHighlighted ? 'true' : 'false'}
      data-selected={selected ? 'true' : undefined}
      onClick={canCopyClick ? () => onCopy(entry.id) : undefined}
      onContextMenu={
        onOpenMenu && !isRenaming
          ? (event) => {
              event.preventDefault();
              openMenuAtAnchor(entry, onOpenMenu, event.currentTarget, event);
            }
          : undefined
      }
      onKeyDown={
        onOpenMenu && !isRenaming
          ? (event) => {
              if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
                event.preventDefault();
                event.stopPropagation();
                openMenuAtAnchor(entry, onOpenMenu, event.currentTarget);
              }
            }
          : undefined
      }
    >
      {showEditControls && (
        <input
          type="checkbox"
          className={styles.checkbox}
          aria-label={`${entry.name} を選択`}
          data-testid={`select-${entry.id}`}
          checked={selected}
          onClick={(event) => {
            event.stopPropagation();
            lastEntryCheckboxShift = event.shiftKey;
          }}
          onChange={() => {
            const shift = lastEntryCheckboxShift;
            lastEntryCheckboxShift = false;
            onToggleSelect?.(entry.id, shift);
          }}
        />
      )}

      {showEditControls && (
        <IconButton
          ref={dragHandleRef}
          type="button"
          className={styles.dragHandle}
          label={`${entry.name} をドラッグして移動`}
          data-testid={`drag-handle-${entry.id}`}
          {...dragHandleProps}
        >
          <span aria-hidden="true">⋮⋮</span>
        </IconButton>
      )}

      {isRenaming && renameSlot ? (
        <div className={styles.renameSlot}>{renameSlot}</div>
      ) : (
        <>
          <button
            ref={(el) => registerRowRef(rowKey, el)}
            type="button"
            className={
              editMode ? `${styles.rowButton} ${styles.rowButtonEditMode}` : styles.rowButton
            }
            tabIndex={tabIndex}
            aria-label={ariaLabel}
            onFocus={() => onRowFocus(rowIndex)}
            onDoubleClick={editMode ? () => onStartRename?.(entry.id) : undefined}
          />
          <span className={styles.info}>
            {pathText && (
              <span className={styles.path} data-testid="entry-path">
                {renderHighlightedText(pathText, highlightTokens)}
              </span>
            )}
            <span className={styles.name} data-testid="entry-name">
              {renderHighlightedText(entry.name, highlightTokens)}
            </span>
            {metaText && (
              <span className={styles.meta} data-testid="entry-meta">
                {renderHighlightedText(metaText, highlightTokens)}
              </span>
            )}
          </span>
          {nowMs !== undefined ? (
            renderCodeDisplay(
              {
                entry,
                path,
                showNextWithin,
                codeCache,
                onCopy: editMode ? NOOP : onCopy,
                onCopyNext: editMode ? NOOP : onCopyNext,
              },
              nowMs,
              true,
            )
          ) : (
            <CodeDisplay
              entry={entry}
              path={path}
              showNextWithin={showNextWithin}
              clock={clock}
              codeCache={codeCache}
              onCopy={editMode ? NOOP : onCopy}
              onCopyNext={editMode ? NOOP : onCopyNext}
            />
          )}
        </>
      )}

      {onOpenMenu && !isRenaming && (
        <IconButton
          type="button"
          className={styles.menuButton}
          label={`${entry.name} のメニュー`}
          aria-haspopup="menu"
          data-testid={`row-menu-button-${entry.id}`}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onOpenMenu(entry, { x: rect.left, y: rect.bottom + 4 });
          }}
        >
          …
        </IconButton>
      )}
    </div>
  );
}

export const EntryRow = memo(function EntryRow(props: EntryRowProps) {
  return renderEntryRow(props);
});
