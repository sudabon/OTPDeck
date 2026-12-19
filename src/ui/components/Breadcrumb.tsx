import { IconButton } from './IconButton';
import { useDroppable } from '@dnd-kit/core';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { NodeId } from '../../core/types';
import type { BrowseStore } from '../store';
import styles from './Breadcrumb.module.css';

export interface BreadcrumbItem {
  id: NodeId;
  name: string;
}

export interface BreadcrumbProps {
  items: readonly BreadcrumbItem[];
  isSearching: boolean;
  browse: BrowseStore;
  onNavigate: (folderId: NodeId) => void;
  crumbInvalidReasons?: ReadonlyMap<NodeId, string>;
  hoveredInvalidCrumbId?: NodeId | null;
  draggingActive?: boolean;
}

const OVERLAY_ID = 'breadcrumb-overflow';

interface CrumbButtonProps {
  item: BreadcrumbItem;
  isCurrent: boolean;
  isSearching: boolean;
  invalidReason: string | null;
  draggingActive: boolean;
  onClick: () => void;
}

function CrumbButton({
  item,
  isCurrent,
  isSearching,
  invalidReason,
  draggingActive,
  onClick,
}: CrumbButtonProps) {
  if (!draggingActive) {
    return (
      <button
        type="button"
        className={isCurrent ? `${styles.crumbButton} ${styles.currentButton}` : styles.crumbButton}
        aria-current={isCurrent && !isSearching ? 'location' : undefined}
        data-testid={`breadcrumb-${item.id}`}
        onClick={onClick}
      >
        {item.name}
      </button>
    );
  }
  return (
    <DroppableCrumbButton
      item={item}
      isCurrent={isCurrent}
      isSearching={isSearching}
      invalidReason={invalidReason}
      draggingActive={draggingActive}
      onClick={onClick}
    />
  );
}

function DroppableCrumbButton({
  item,
  isCurrent,
  isSearching,
  invalidReason,
  draggingActive,
  onClick,
}: CrumbButtonProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: `crumb:${item.id}`,
    disabled: !draggingActive,
  });

  const className = [
    styles.crumbButton,
    isCurrent ? styles.currentButton : '',
    isOver && !invalidReason ? styles.crumbDropTarget : '',
    invalidReason ? styles.crumbInvalid : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={className}
      aria-current={isCurrent && !isSearching ? 'location' : undefined}
      data-testid={`breadcrumb-${item.id}`}
      data-invalid={invalidReason ? 'true' : undefined}
      onClick={onClick}
    >
      {item.name}
    </button>
  );
}

export const Breadcrumb = memo(function Breadcrumb({
  items,
  isSearching,
  browse,
  onNavigate,
  crumbInvalidReasons,
  hoveredInvalidCrumbId = null,
  draggingActive = false,
}: BreadcrumbProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    browse.getState().removeOverlay(OVERLAY_ID);
  }, [browse]);

  const openMenu = useCallback(() => {
    setMenuOpen(true);
    browse.getState().pushOverlay({
      id: OVERLAY_ID,
      onClose: () => {
        setMenuOpen(false);
        trigger.current?.focus();
      },
    });
  }, [browse]);

  useEffect(() => {
    return () => {
      browse.getState().removeOverlay(OVERLAY_ID);
    };
  }, [browse]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [menuOpen, closeMenu]);

  useLayoutEffect(() => {
    const navEl = navRef.current;
    const measureEl = measureRef.current;
    if (!navEl || !measureEl) return;

    const evaluate = () => {
      if (items.length <= 2) {
        setCollapsed(false);
        return;
      }
      const available = navEl.clientWidth;
      const needed = measureEl.scrollWidth;
      if (available > 0 && needed > available) {
        setCollapsed(true);
      } else {
        setCollapsed(false);
      }
    };

    evaluate();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => evaluate());
      observer.observe(navEl);
      return () => observer.disconnect();
    }
    return undefined;
  }, [items]);

  const isCollapsedActive = collapsed && items.length > 2;
  const isMenuVisible = menuOpen && isCollapsedActive;
  const hiddenItems = isCollapsedActive ? items.slice(1, -1) : [];

  useEffect(() => {
    if (!isCollapsedActive && menuOpen) {
      browse.getState().removeOverlay(OVERLAY_ID);
    }
  }, [isCollapsedActive, menuOpen, browse]);

  const hoveredInvalidReason =
    hoveredInvalidCrumbId && crumbInvalidReasons
      ? (crumbInvalidReasons.get(hoveredInvalidCrumbId) ?? null)
      : null;

  return (
    <nav ref={navRef} className={styles.nav} aria-label="パンくずリスト">
      {/* 全要素を表示した場合の幅を測る非表示行 */}
      <div
        ref={measureRef}
        className={styles.measure}
        aria-hidden="true"
        data-testid="breadcrumb-measure"
      >
        {items.map((item, index) => (
          <span key={item.id}>
            {index > 0 && ' / '}
            {item.name}
          </span>
        ))}
      </div>

      <ol className={styles.list}>
        {isCollapsedActive ? (
          <>
            <li className={styles.item}>
              <CrumbButton
                item={items[0]!}
                isCurrent={false}
                isSearching={isSearching}
                invalidReason={crumbInvalidReasons?.get(items[0]!.id) ?? null}
                draggingActive={draggingActive}
                onClick={() => {
                  closeMenu();
                  onNavigate(items[0]!.id);
                }}
              />
            </li>
            <li className={styles.item}>
              <span className={styles.separator} aria-hidden="true">
                /
              </span>
              <IconButton
                ref={trigger}
                type="button"
                className={styles.crumbButton}
                label="省略された階層を表示"
                aria-haspopup="menu"
                aria-expanded={isMenuVisible}
                onClick={() => {
                  if (isMenuVisible) closeMenu();
                  else openMenu();
                }}
              >
                …
              </IconButton>
            </li>
            <li className={`${styles.item} ${styles.itemCurrent}`}>
              <span className={styles.separator} aria-hidden="true">
                /
              </span>
              <CrumbButton
                item={items[items.length - 1]!}
                isCurrent={true}
                isSearching={isSearching}
                invalidReason={crumbInvalidReasons?.get(items[items.length - 1]!.id) ?? null}
                draggingActive={draggingActive}
                onClick={() => {
                  closeMenu();
                  onNavigate(items[items.length - 1]!.id);
                }}
              />
            </li>
          </>
        ) : (
          items.map((item, index) => {
            const isLast = index === items.length - 1;
            return (
              <li
                key={item.id}
                className={isLast ? `${styles.item} ${styles.itemCurrent}` : styles.item}
              >
                {index > 0 && (
                  <span className={styles.separator} aria-hidden="true">
                    /
                  </span>
                )}
                <CrumbButton
                  item={item}
                  isCurrent={isLast}
                  isSearching={isSearching}
                  invalidReason={crumbInvalidReasons?.get(item.id) ?? null}
                  draggingActive={draggingActive}
                  onClick={() => {
                    closeMenu();
                    onNavigate(item.id);
                  }}
                />
              </li>
            );
          })
        )}
      </ol>

      {hoveredInvalidReason && (
        <div role="tooltip" className={styles.invalidTooltip} data-testid="invalid-drop-tooltip">
          {hoveredInvalidReason}
        </div>
      )}

      {isMenuVisible && hiddenItems.length > 0 && (
        <div role="menu" className={styles.popover} aria-label="省略された階層">
          {hiddenItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={styles.popoverItem}
              onClick={() => {
                closeMenu();
                onNavigate(item.id);
              }}
            >
              {item.name}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
});
