import { IconButton } from './IconButton';
import { useEffect, useRef, useState } from 'react';
import { suggestEnvTag } from '../../core/envTag';
import type { EnvTag } from '../../core/types';
import { EMPTY_NAME_ERROR, formatDuplicateSiblingWarning } from '../edit/messages';
import styles from './InlineNameInput.module.css';

export interface InlineNameInputProps {
  initialValue?: string;
  selectAllOnMount?: boolean;
  placeholder?: string;
  ariaLabel: string;
  suggestEnvTagEnabled?: boolean;
  commitOnBlur?: boolean;
  findDuplicateName?: (name: string) => string | null;
  onCommit: (name: string, envTag?: EnvTag) => void;
  onCancel: () => void;
  testId?: string;
}

const BADGE_CLASS: Record<EnvTag, string> = {
  prod: styles.badgeProd!,
  stg: styles.badgeStg!,
  dev: styles.badgeDev!,
  other: styles.badgeOther!,
};

export function InlineNameInput({
  initialValue = '',
  selectAllOnMount = false,
  placeholder,
  ariaLabel,
  suggestEnvTagEnabled = false,
  commitOnBlur = true,
  findDuplicateName,
  onCommit,
  onCancel,
  testId = 'inline-name-input',
}: InlineNameInputProps) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [dismissedTag, setDismissedTag] = useState<EnvTag | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const finishedRef = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (selectAllOnMount) {
      el.select();
    }
  }, [selectAllOnMount]);

  const rawSuggested = suggestEnvTagEnabled ? suggestEnvTag(value) : undefined;
  const activeSuggestedTag =
    rawSuggested !== undefined && rawSuggested !== dismissedTag ? rawSuggested : undefined;

  const duplicateName = findDuplicateName ? findDuplicateName(value) : null;

  const commit = (allowCancelWhenEmpty: boolean) => {
    if (finishedRef.current) return;
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      if (allowCancelWhenEmpty) {
        finishedRef.current = true;
        onCancel();
      } else {
        setError(EMPTY_NAME_ERROR);
        inputRef.current?.focus();
      }
      return;
    }
    finishedRef.current = true;
    onCommit(trimmed, activeSuggestedTag);
  };

  const cancel = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCancel();
  };

  return (
    <div
      ref={containerRef}
      className={styles.wrapper}
      onBlur={(event) => {
        if (!commitOnBlur) return;
        const nextFocus = event.relatedTarget as Node | null;
        if (nextFocus && containerRef.current?.contains(nextFocus)) return;
        commit(true);
      }}
    >
      <div className={styles.inputRow}>
        <input
          ref={inputRef}
          type="text"
          className={error ? `${styles.input} ${styles.inputError}` : styles.input}
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={error ? 'true' : undefined}
          data-testid={testId}
          onChange={(event) => {
            const nextVal = event.target.value;
            setValue(nextVal);
            if (error) setError(null);
            if (suggestEnvTagEnabled) {
              const nextTag = suggestEnvTag(nextVal);
              if (nextTag !== dismissedTag) {
                setDismissedTag(null);
              }
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              commit(false);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              cancel();
            }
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
              data-testid="dismiss-env-tag"
              onMouseDown={(event) => {
                // input の blur を防いで提案だけを外す
                event.preventDefault();
              }}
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
        <p className={styles.error} role="alert" data-testid="inline-name-error">
          {error}
        </p>
      )}

      {!error && duplicateName !== null && (
        <p className={styles.warning} role="status" data-testid="duplicate-name-warning">
          {formatDuplicateSiblingWarning(duplicateName)}
        </p>
      )}
    </div>
  );
}
