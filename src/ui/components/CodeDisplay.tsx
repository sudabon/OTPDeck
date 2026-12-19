import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { counterAt, secondsRemaining } from '../../core/totp';
import type { EntryNode } from '../../core/types';
import { logger } from '../../logging/logger';
import type { ClockStore } from '../clock';
import type { CodeCache } from '../codeCache';
import { codePlaceholder, formatNextCodeCopyLabel, splitCode } from '../format';
import { CountdownRing } from './CountdownRing';
import styles from './CodeDisplay.module.css';

export interface CodeDisplayProps {
  entry: EntryNode;
  path: readonly string[];
  showNextWithin: number;
  clock: ClockStore;
  nowMs?: number;
  codeCache: CodeCache;
  onCopy: (entryId: string) => void;
  onCopyNext: (entryId: string) => void;
}

interface AsyncCodeDigitsProps {
  entry: EntryNode;
  counter: bigint;
  currentCounter: bigint;
  codeCache: CodeCache;
}

function AsyncCodeDigits({ entry, counter, currentCounter, codeCache }: AsyncCodeDigitsProps) {
  const { secret, algorithm, digits, period } = entry.otp;
  const requestKey = `${entry.id}:${secret}:${algorithm}:${digits}:${period}:${counter.toString()}`;
  const [resolved, setResolved] = useState<{ key: string; code: string | null } | null>(null);

  useEffect(() => {
    let active = true;
    void codeCache
      .getCodeForCounter(entry.id, entry.otp, counter, currentCounter)
      .then((code) => {
        if (active) {
          setResolved({ key: requestKey, code });
        }
      })
      .catch(() => {
        if (!active) return;
        logger.error('TOTP calculation failed');
        setResolved({ key: requestKey, code: null });
      });
    return () => {
      active = false;
    };
  }, [
    entry.id,
    entry.otp,
    secret,
    algorithm,
    digits,
    period,
    counter,
    currentCounter,
    codeCache,
    requestKey,
  ]);

  if (resolved?.key === requestKey && resolved.code === null)
    return (
      <span role="alert" className={styles.error}>
        コード計算失敗
      </span>
    );
  const code = resolved && resolved.key === requestKey ? resolved.code : null;
  const [first, second] = code ? splitCode(code) : codePlaceholder(digits);

  return (
    <span
      className={code ? styles.currentCode : `${styles.currentCode} ${styles.placeholder}`}
      data-testid="current-code"
      data-ready={code ? 'true' : 'false'}
    >
      <span>{first}</span>
      <span>{second}</span>
    </span>
  );
}

interface NextCodeButtonProps {
  entry: EntryNode;
  path: readonly string[];
  currentCounter: bigint;
  codeCache: CodeCache;
  onCopyNext: (entryId: string) => void;
}

function NextCodeButton({
  entry,
  path,
  currentCounter,
  codeCache,
  onCopyNext,
}: NextCodeButtonProps) {
  const nextCounter = currentCounter + 1n;
  const cached = codeCache.peekCodeForCounter(entry.id, entry.otp, nextCounter);
  const { secret, algorithm, digits, period } = entry.otp;
  const requestKey =
    cached !== undefined
      ? ''
      : `${entry.id}:${secret}:${algorithm}:${digits}:${period}:${nextCounter.toString()}`;
  const [resolved, setResolved] = useState<{ key: string; code: string | null } | null>(null);

  useEffect(() => {
    if (cached !== undefined) return;
    let active = true;
    void codeCache
      .getCodeForCounter(entry.id, entry.otp, nextCounter, currentCounter)
      .then((code) => {
        if (active) {
          setResolved({ key: requestKey, code });
        }
      })
      .catch(() => {
        if (!active) return;
        logger.error('Next TOTP calculation failed');
        setResolved({ key: requestKey, code: null });
      });
    return () => {
      active = false;
    };
  }, [
    cached,
    entry.id,
    entry.otp,
    secret,
    algorithm,
    digits,
    period,
    nextCounter,
    currentCounter,
    codeCache,
    requestKey,
  ]);

  if (cached === undefined && resolved?.key === requestKey && resolved.code === null)
    return (
      <span role="alert" className={styles.error}>
        次のコード計算失敗
      </span>
    );
  const nextCode =
    cached !== undefined ? cached : resolved && resolved.key === requestKey ? resolved.code : null;
  const [first, second] = nextCode ? splitCode(nextCode) : codePlaceholder(digits);

  return (
    <span className={styles.nextCode} data-testid="next-code-button">
      <button
        type="button"
        tabIndex={-1}
        className={styles.nextButton}
        aria-label={formatNextCodeCopyLabel(path, entry.name)}
        onClick={(event) => {
          event.stopPropagation();
          onCopyNext(entry.id);
        }}
      />
      <span aria-hidden="true">次</span>
      <span className={styles.nextCodeDigits}>
        <span>{first}</span>
        <span>{second}</span>
      </span>
    </span>
  );
}

function CodeDisplayWithClock(props: Omit<CodeDisplayProps, 'nowMs'>) {
  const nowMs = useSyncExternalStore(props.clock.subscribe, () => props.clock.getState().nowMs);
  return renderCodeDisplay(props, nowMs);
}

export const CodeDisplay = memo(function CodeDisplay(props: CodeDisplayProps) {
  if (props.nowMs === undefined) {
    return <CodeDisplayWithClock {...props} />;
  }
  return renderCodeDisplay(props, props.nowMs);
});

export function renderCodeDisplay(
  {
    entry,
    path,
    showNextWithin,
    codeCache,
    onCopy,
    onCopyNext,
  }: Omit<CodeDisplayProps, 'clock' | 'nowMs'>,
  nowMs: number,
  omitWrapperClick = false,
) {
  const currentCounter = counterAt(entry.otp.period, nowMs);
  const remaining = secondsRemaining(entry.otp.period, nowMs);
  const showNext = showNextWithin > 0 && remaining <= showNextWithin;

  const cachedCode = codeCache.peekCodeForCounter(entry.id, entry.otp, currentCounter);
  let currentCodeEl;
  if (cachedCode !== undefined) {
    const [first, second] = splitCode(cachedCode);
    currentCodeEl = (
      <span className={styles.currentCode} data-testid="current-code" data-ready="true">
        <span>{first}</span>
        <span>{second}</span>
      </span>
    );
  } else {
    currentCodeEl = (
      <AsyncCodeDigits
        entry={entry}
        counter={currentCounter}
        currentCounter={currentCounter}
        codeCache={codeCache}
      />
    );
  }

  const reserveNextSlot = showNextWithin > 0;
  const [nextPlaceholderFirst, nextPlaceholderSecond] = codePlaceholder(entry.otp.digits);

  return (
    <span
      className={styles.wrapper}
      onClick={omitWrapperClick ? undefined : () => onCopy(entry.id)}
    >
      {reserveNextSlot ? (
        <span className={styles.codeStack}>
          {currentCodeEl}
          {showNext ? (
            <NextCodeButton
              entry={entry}
              path={path}
              currentCounter={currentCounter}
              codeCache={codeCache}
              onCopyNext={onCopyNext}
            />
          ) : (
            <span
              className={`${styles.nextCode} ${styles.nextCodePlaceholder}`}
              aria-hidden="true"
              data-testid="next-code-placeholder"
            >
              <span>次</span>
              <span className={styles.nextCodeDigits}>
                <span>{nextPlaceholderFirst}</span>
                <span>{nextPlaceholderSecond}</span>
              </span>
            </span>
          )}
        </span>
      ) : (
        currentCodeEl
      )}
      <CountdownRing period={entry.otp.period} remaining={remaining} isWarning={showNext} />
    </span>
  );
}
