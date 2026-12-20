import { memo } from 'react';
import styles from './CountdownRing.module.css';

const RADIUS = 10;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export interface CountdownRingProps {
  period: number;
  remaining: number;
  isWarning: boolean;
}

export const CountdownRing = memo(function CountdownRing({
  period,
  remaining,
  isWarning,
}: CountdownRingProps) {
  const ratio = Math.max(0, Math.min(1, remaining / period));
  const dashOffset = CIRCUMFERENCE * (1 - ratio);

  return (
    <svg
      className={styles.ring}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-testid="countdown-ring"
      data-remaining={remaining}
      data-period={period}
      data-warning={isWarning ? 'true' : 'false'}
    >
      <circle
        className={isWarning ? `${styles.progress} ${styles.warning}` : styles.progress}
        cx="12"
        cy="12"
        r={RADIUS}
        strokeDashoffset={dashOffset}
      />
    </svg>
  );
});
