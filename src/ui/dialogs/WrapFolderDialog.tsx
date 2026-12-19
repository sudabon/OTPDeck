import { Modal } from './Modal';
import { IconButton } from '../components/IconButton';
import { useEffect, useRef, useState } from 'react';
import { suggestEnvTag } from '../../core/envTag';
import type { EnvTag } from '../../core/types';
import { EMPTY_NAME_ERROR, formatDuplicateSiblingWarning } from '../edit/messages';
import type { BrowseStore } from '../store';
import styles from './WrapFolderDialog.module.css';

export const WRAP_FOLDER_OVERLAY_ID = 'wrap-folder-dialog';

export interface WrapFolderDialogProps {
  browse: BrowseStore;
  count: number;
  placeholder: string;
  findDuplicateName: (name: string) => string | null;
  onConfirm: (name: string, envTag?: EnvTag) => void;
  onCancel: () => void;
}

const BADGE_CLASS: Record<EnvTag, string> = {
  prod: styles.badgeProd!,
  stg: styles.badgeStg!,
  dev: styles.badgeDev!,
  other: styles.badgeOther!,
};

export function WrapFolderDialog({
  browse,
  count,
  placeholder,
  findDuplicateName,
  onConfirm,
  onCancel,
}: WrapFolderDialogProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dismissedTag, setDismissedTag] = useState<EnvTag | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    browse.getState().pushOverlay({
      id: WRAP_FOLDER_OVERLAY_ID,
      onClose: () => onCancelRef.current(),
    });
    return () => {
      browse.getState().removeOverlay(WRAP_FOLDER_OVERLAY_ID);
    };
  }, [browse]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const rawSuggested = suggestEnvTag(name);
  const activeSuggestedTag =
    rawSuggested !== undefined && rawSuggested !== dismissedTag ? rawSuggested : undefined;
  const duplicateName = findDuplicateName(name);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError(EMPTY_NAME_ERROR);
      inputRef.current?.focus();
      return;
    }
    onConfirm(trimmed, activeSuggestedTag);
  };

  return (
    <Modal browse={browse} className={styles.backdrop} label="新しいフォルダにまとめる">
      <div className={styles.dialog} data-testid="wrap-folder-dialog">
        <h2 className={styles.title}>新しいフォルダにまとめる</h2>
        <p className={styles.subtitle}>選択中の {count} 項目を新しいフォルダに入れます</p>
        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          <div className={styles.inputRow}>
            <input
              ref={inputRef}
              type="text"
              className={styles.input}
              value={name}
              placeholder={placeholder}
              aria-label="新しいフォルダ名"
              data-testid="wrap-folder-name-input"
              onChange={(event) => {
                const next = event.target.value;
                setName(next);
                if (error) setError(null);
                const nextTag = suggestEnvTag(next);
                if (nextTag !== dismissedTag) setDismissedTag(null);
              }}
            />
            {activeSuggestedTag && (
              <span
                className={`${styles.badge} ${BADGE_CLASS[activeSuggestedTag]}`}
                data-testid="suggested-env-tag"
                data-env-tag={activeSuggestedTag}
              >
                <span>{activeSuggestedTag}</span>
                <IconButton
                  type="button"
                  className={styles.dismissBadge}
                  label="環境タグの提案を外す"
                  onClick={() => {
                    setDismissedTag(activeSuggestedTag);
                    inputRef.current?.focus();
                  }}
                >
                  ×
                </IconButton>
              </span>
            )}
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {!error && duplicateName !== null && (
            <p className={styles.warning} role="status">
              {formatDuplicateSiblingWarning(duplicateName)}
            </p>
          )}
          <footer className={styles.footer}>
            <button type="button" className={styles.secondaryButton} onClick={onCancel}>
              キャンセル
            </button>
            <button type="submit" className={styles.primaryButton}>
              まとめる
            </button>
          </footer>
        </form>
      </div>
    </Modal>
  );
}
