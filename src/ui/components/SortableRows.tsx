import { useDroppable } from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import type { CSSProperties } from 'react';
import { INTO_PREFIX } from '../edit/dnd';
import { EntryRow, type EntryRowProps } from './EntryRow';
import { FolderRow, type FolderRowProps } from './FolderRow';

function toTransformStyle(
  transform: { x: number; y: number } | null,
  transition: string | undefined,
): CSSProperties | undefined {
  if (!transform && !transition) return undefined;
  return {
    transform: transform
      ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
      : undefined,
    transition,
  };
}

export interface SortableFolderRowProps extends FolderRowProps {
  dndEnabled: boolean;
  draggingActive: boolean;
}

export function SortableFolderRow({
  dndEnabled,
  draggingActive,
  ...props
}: SortableFolderRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: props.folder.id,
    disabled: !dndEnabled,
  });

  const { setNodeRef: setIntoRef, isOver } = useDroppable({
    id: `${INTO_PREFIX}${props.folder.id}`,
    disabled: !dndEnabled || !draggingActive || isDragging,
  });

  const isInvalid = Boolean(props.invalidDropReason);

  return (
    <FolderRow
      {...props}
      rowRef={setNodeRef}
      rowStyle={toTransformStyle(transform, transition)}
      dragHandleRef={setActivatorNodeRef}
      dragHandleProps={dndEnabled ? { ...attributes, ...listeners } : undefined}
      intoDropRef={dndEnabled ? setIntoRef : undefined}
      isDragging={isDragging}
      isDropTarget={isOver && !isInvalid}
      showInvalidTooltip={isOver && isInvalid}
    />
  );
}

export interface SortableEntryRowProps extends EntryRowProps {
  dndEnabled: boolean;
}

export function SortableEntryRow({ dndEnabled, ...props }: SortableEntryRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: props.entry.id,
    disabled: !dndEnabled,
  });

  return (
    <EntryRow
      {...props}
      rowRef={setNodeRef}
      rowStyle={toTransformStyle(transform, transition)}
      dragHandleRef={setActivatorNodeRef}
      dragHandleProps={dndEnabled ? { ...attributes, ...listeners } : undefined}
      isDragging={isDragging}
    />
  );
}
