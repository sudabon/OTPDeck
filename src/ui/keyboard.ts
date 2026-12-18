import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ROOT_ID, type NodeId, type Vault } from '../core/types';
import type { BrowseStore } from './store';

export interface RowDescriptor {
  key: string;
  kind: 'folder' | 'entry';
  id: NodeId;
}

export type PendingFocusTarget =
  { type: 'first' } | { type: 'folder'; folderId: NodeId } | { type: 'rowKey'; key: string } | null;

export interface UseKeyboardNavigationOptions {
  browse: BrowseStore;
  vault: Vault;
  currentFolderId: NodeId;
  rows: readonly RowDescriptor[];
  searchInputRef: RefObject<HTMLInputElement | null>;
  onOpenFolder: (folderId: NodeId) => void;
  onGoUp: () => NodeId | null;
  onCopyEntry: (entryId: NodeId, kind: 'current' | 'next') => void;
  onAltReorder?: (nodeId: NodeId, direction: -1 | 1) => boolean;
  onUndo?: () => void;
  isDragging?: boolean;
  browseHidden?: boolean;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'file',
]);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(target.type.toLowerCase());
  }
  const tag = target.tagName;
  return tag === 'TEXTAREA' || tag === 'SELECT';
}

function isSortableHandle(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.getAttribute('aria-roledescription') === 'sortable';
}

function isMacPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? '';
  return /mac/i.test(platform);
}

export function useKeyboardNavigation({
  browse,
  vault,
  currentFolderId,
  rows,
  searchInputRef,
  onOpenFolder,
  onGoUp,
  onCopyEntry,
  onAltReorder,
  onUndo,
  isDragging = false,
  browseHidden = false,
}: UseKeyboardNavigationOptions) {
  const [activeIndex, setActiveIndex] = useState(0);
  const pendingFocusRef = useRef<PendingFocusTarget>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const latestRef = useRef({
    browse,
    vault,
    currentFolderId,
    rows,
    onOpenFolder,
    onGoUp,
    onCopyEntry,
    onAltReorder,
    onUndo,
    isDragging,
    browseHidden,
  });

  useEffect(() => {
    latestRef.current = {
      browse,
      vault,
      currentFolderId,
      rows,
      onOpenFolder,
      onGoUp,
      onCopyEntry,
      onAltReorder,
      onUndo,
      isDragging,
      browseHidden,
    };
  });

  useEffect(() => {
    const pendingFocus = pendingFocusRef.current;
    if (!pendingFocus) return;
    pendingFocusRef.current = null;
    if (pendingFocus.type === 'first') {
      if (rows.length > 0) {
        const firstKey = rows[0]!.key;
        rowRefs.current.get(firstKey)?.focus();
      } else {
        searchInputRef.current?.focus();
      }
      return;
    }
    if (pendingFocus.type === 'folder') {
      const idx = rows.findIndex((r) => r.kind === 'folder' && r.id === pendingFocus.folderId);
      if (idx >= 0) {
        rowRefs.current.get(rows[idx]!.key)?.focus();
      } else if (rows.length > 0) {
        rowRefs.current.get(rows[0]!.key)?.focus();
      } else {
        searchInputRef.current?.focus();
      }
      return;
    }
    if (pendingFocus.type === 'rowKey') {
      const idx = rows.findIndex((r) => r.key === pendingFocus.key);
      if (idx >= 0) {
        setActiveIndex(idx);
        rowRefs.current.get(pendingFocus.key)?.focus();
      } else if (rows.length > 0) {
        rowRefs.current.get(rows[0]!.key)?.focus();
      } else {
        searchInputRef.current?.focus();
      }
    }
  }, [currentFolderId, rows, searchInputRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;

      const {
        browse: currentBrowse,
        vault: currentVault,
        currentFolderId: folderId,
        rows: currentRows,
        onOpenFolder: openFolder,
        onGoUp: goUp,
        onCopyEntry: copyEntry,
        onAltReorder: altReorder,
        onUndo: undo,
        isDragging: dragging,
        browseHidden: hidden,
      } = latestRef.current;

      // 上下キーの roving tabindex を保ち、Tab でも全行と次コードへ表示順に移れるようにする。
      if (
        event.key === 'Tab' &&
        !dragging &&
        !hidden &&
        !currentBrowse.getState().overlayStack.length
      ) {
        const controls = Array.from(
          document.querySelectorAll<HTMLElement>('[data-browse] :is(button, input):not(:disabled)'),
        );
        const index = controls.indexOf(document.activeElement as HTMLElement);
        const next = controls[index + (event.shiftKey ? -1 : 1)];
        if (index >= 0 && next?.tabIndex === -1) {
          event.preventDefault();
          next.focus();
          return;
        }
      }

      // dnd-kit のキーボードドラッグ中は @dnd-kit 側のセンサーへキー入力を譲る
      if (dragging) {
        return;
      }

      const browseState = currentBrowse.getState();

      if (browseState.overlayStack.length > 0) {
        if (event.key === 'Escape') {
          event.preventDefault();
          browseState.closeTopOverlay();
        }
        return;
      }

      if (hidden) {
        return;
      }

      const searchEl = searchInputRef.current;
      const isSearchInput = event.target === searchEl;
      if (!isSearchInput && isEditableElement(event.target)) {
        return;
      }

      // 編集モード中の Cmd/Ctrl+Z で元に戻す（入力欄外・Shiftなし・モーダルなし・IME変換外）
      if (
        !isSearchInput &&
        browseState.edit.editMode &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'z'
      ) {
        const mac = isMacPlatform();
        const isUndoShortcut = mac
          ? event.metaKey && !event.ctrlKey
          : event.ctrlKey && !event.metaKey;
        if (isUndoShortcut && undo) {
          event.preventDefault();
          undo();
          return;
        }
      }

      // ドラッグハンドル上では Space/Enter 等を @dnd-kit のキーボードセンサーへ譲る
      if (isSortableHandle(event.target)) {
        return;
      }

      // 編集モード中の Alt+↑ / Alt+↓ で同じ階層内の並べ替え
      if (
        !isSearchInput &&
        browseState.edit.editMode &&
        browseState.searchQuery.trim().length === 0 &&
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        const activeEl = document.activeElement;
        const focusedIdx = currentRows.findIndex(
          (row) => rowRefs.current.get(row.key) === activeEl,
        );
        if (focusedIdx >= 0 && altReorder) {
          const row = currentRows[focusedIdx]!;
          if (row.key.startsWith('item:')) {
            event.preventDefault();
            const direction: -1 | 1 = event.key === 'ArrowUp' ? -1 : 1;
            const moved = altReorder(row.id, direction);
            if (moved) {
              pendingFocusRef.current = { type: 'rowKey', key: row.key };
            }
          }
        }
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (browseState.searchQuery !== '') {
          browseState.setSearchQuery('', currentVault);
        }
        searchEl?.focus();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const activeEl = document.activeElement;
      const focusedRowIndex = currentRows.findIndex(
        (row) => rowRefs.current.get(row.key) === activeEl,
      );

      if (event.key === '/' && !isSearchInput) {
        event.preventDefault();
        searchEl?.focus();
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (currentRows.length === 0) return;
        const nextIndex =
          focusedRowIndex === -1 ? 0 : Math.min(currentRows.length - 1, focusedRowIndex + 1);
        setActiveIndex(nextIndex);
        rowRefs.current.get(currentRows[nextIndex]!.key)?.focus();
        return;
      }

      if (event.key === 'ArrowUp') {
        if (focusedRowIndex === 0) {
          event.preventDefault();
          searchEl?.focus();
        } else if (focusedRowIndex > 0) {
          event.preventDefault();
          const prevIndex = focusedRowIndex - 1;
          setActiveIndex(prevIndex);
          rowRefs.current.get(currentRows[prevIndex]!.key)?.focus();
        }
        return;
      }

      if (event.key === 'Enter') {
        if (isSearchInput) {
          const isSearching = browseState.searchQuery.trim().length > 0;
          if (isSearching && currentRows.length === 1 && currentRows[0]!.kind === 'entry') {
            event.preventDefault();
            copyEntry(currentRows[0]!.id, event.shiftKey ? 'next' : 'current');
          }
          return;
        }
        if (focusedRowIndex >= 0) {
          const row = currentRows[focusedRowIndex]!;
          event.preventDefault();
          if (row.kind === 'folder') {
            if (!event.shiftKey) {
              pendingFocusRef.current = { type: 'first' };
              openFolder(row.id);
            }
          } else {
            copyEntry(row.id, event.shiftKey ? 'next' : 'current');
          }
        }
        return;
      }

      if (event.key === 'ArrowRight') {
        if (isSearchInput) return;
        if (focusedRowIndex >= 0) {
          const row = currentRows[focusedRowIndex]!;
          event.preventDefault();
          if (row.kind === 'folder') {
            pendingFocusRef.current = { type: 'first' };
            openFolder(row.id);
          } else {
            copyEntry(row.id, 'current');
          }
        }
        return;
      }

      if (event.key === 'Backspace' || event.key === 'ArrowLeft') {
        if (browseState.searchQuery.length > 0) return;
        if (folderId === ROOT_ID) return;
        event.preventDefault();
        const prevFolderId = goUp();
        if (prevFolderId) {
          pendingFocusRef.current = { type: 'folder', folderId: prevFolderId };
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [searchInputRef]);

  const effectiveActiveIndex =
    rows.length === 0 ? -1 : activeIndex >= 0 && activeIndex < rows.length ? activeIndex : 0;

  const registerRowRef = useCallback((key: string, el: HTMLButtonElement | null) => {
    if (el) rowRefs.current.set(key, el);
    else rowRefs.current.delete(key);
  }, []);

  const handleRowFocus = useCallback((index: number) => {
    setActiveIndex(index);
  }, []);

  const getRowElement = useCallback((key: string) => rowRefs.current.get(key), []);

  function getTabIndex(index: number): number {
    return index === effectiveActiveIndex ? 0 : -1;
  }

  return {
    registerRowRef,
    getRowElement,
    getTabIndex,
    handleRowFocus,
  };
}
