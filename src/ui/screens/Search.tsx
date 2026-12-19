import type { ReactNode } from 'react';
import { memo, useMemo, useSyncExternalStore } from 'react';
import type { SearchHit } from '../../core/search';
import type { EntryNode, EnvTag, NodeId } from '../../core/types';
import type { ClockStore } from '../clock';
import type { CodeCache } from '../codeCache';
import { renderEntryRow } from '../components/EntryRow';
import type { RowMenuPosition } from '../components/RowMenu';
import { tokenizeQuery } from '../highlight';
import styles from './Search.module.css';

export interface EntryMetaIndex {
  path: readonly string[];
  pathText: string;
  metaText: string;
  copyLabel: string;
  envTag: EnvTag | undefined;
}

export interface SearchProps {
  entryMeta: ReadonlyMap<NodeId, EntryMetaIndex>;
  query: string;
  hits: readonly SearchHit[];
  editMode?: boolean;
  showNextWithin: number;
  clock: ClockStore;
  codeCache: CodeCache;
  getTabIndex: (index: number) => number;
  registerRowRef: (key: string, el: HTMLButtonElement | null) => void;
  onRowFocus: (index: number) => void;
  onCopy: (entryId: NodeId) => void;
  onCopyNext: (entryId: NodeId) => void;
  onOpenMenu?: (entry: EntryNode, position: RowMenuPosition) => void;
  renamingId?: NodeId | null;
  renderRenameSlot?: (entry: EntryNode) => ReactNode;
}

export const Search = memo(function Search({
  entryMeta,
  query,
  hits,
  editMode,
  showNextWithin,
  clock,
  codeCache,
  getTabIndex,
  registerRowRef,
  onRowFocus,
  onCopy,
  onCopyNext,
  onOpenMenu,
  renamingId = null,
  renderRenameSlot,
}: SearchProps) {
  const nowMs = useSyncExternalStore(clock.subscribe, () => clock.getState().nowMs);
  const highlightTokens = useMemo(() => tokenizeQuery(query), [query]);

  if (hits.length === 0) {
    return (
      <div className={styles.empty} role="status">
        一致するエントリはありません
      </div>
    );
  }

  return (
    <div className={styles.list} data-testid="search-results">
      {hits.map((hit, index) => {
        const key = `search:${hit.entry.id}`;
        const meta = entryMeta.get(hit.entry.id);
        return renderEntryRow(
          {
            rowKey: key,
            rowIndex: index,
            entry: hit.entry,
            path: meta?.path ?? hit.path,
            pathText: meta?.pathText,
            metaText: meta?.metaText,
            copyLabel: meta?.copyLabel,
            envTag: meta?.envTag,
            showPath: true,
            editMode,
            showEditControls: false,
            highlightTokens,
            showNextWithin,
            clock,
            nowMs,
            codeCache,
            tabIndex: getTabIndex(index),
            registerRowRef,
            onRowFocus,
            onCopy,
            onCopyNext,
            onOpenMenu,
            isRenaming: renamingId === hit.entry.id,
            renameSlot: renamingId === hit.entry.id ? renderRenameSlot?.(hit.entry) : undefined,
          },
          key,
        );
      })}
    </div>
  );
});
