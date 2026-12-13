import styles from './SelectionActionBar.module.css';

export interface SelectionActionBarProps {
  count: number;
  canWrap: boolean;
  wrapDisabledReason?: string;
  onMove: () => void;
  onWrap: () => void;
  onDelete: () => void;
  onClear: () => void;
}

export function SelectionActionBar({
  count,
  canWrap,
  wrapDisabledReason,
  onMove,
  onWrap,
  onDelete,
  onClear,
}: SelectionActionBarProps) {
  if (count <= 0) return null;

  return (
    <div
      className={styles.bar}
      role="region"
      aria-label="選択中の操作"
      data-testid="selection-action-bar"
    >
      <div className={styles.topRow}>
        <span className={styles.count} data-testid="selection-count">
          {count}件選択
        </span>
        <button type="button" className={styles.clearButton} onClick={onClear}>
          選択解除
        </button>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.actionButton} onClick={onMove}>
          移動…
        </button>
        <button
          type="button"
          className={
            canWrap
              ? styles.actionButton
              : `${styles.actionButton} ${styles.actionButtonDisabled}`
          }
          disabled={!canWrap}
          title={!canWrap ? wrapDisabledReason : undefined}
          onClick={onWrap}
        >
          まとめる
        </button>
        <button
          type="button"
          className={`${styles.actionButton} ${styles.dangerButton}`}
          onClick={onDelete}
        >
          削除
        </button>
      </div>
      {!canWrap && wrapDisabledReason && (
        <p className={styles.reason} role="status" data-testid="wrap-disabled-reason">
          {wrapDisabledReason}
        </p>
      )}
    </div>
  );
}
