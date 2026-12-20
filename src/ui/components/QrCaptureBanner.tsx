import { useStore } from 'zustand';
import {
  QR_PENDING_UNLOCK_MESSAGE,
  QR_WAITING_MESSAGE,
  type QrCaptureController,
} from '../qrCapture';
import styles from './QrCaptureBanner.module.css';

interface Props {
  qr: QrCaptureController;
  /** ボールトが未解除か（status !== 'unlocked'）。true のとき保留中の読み取りを解除待ちとして案内する。 */
  locked: boolean;
}

/** 範囲選択の読み取り待ち・案内・ロック中の保留を、ロック画面を含むどの画面でも上部に出す。 */
export function QrCaptureBanner({ qr, locked }: Props) {
  const waiting = useStore(qr.ui, (s) => s.waiting);
  const notice = useStore(qr.ui, (s) => s.notice);
  const pending = useStore(qr.ui, (s) => s.pendingCapture !== null);
  const showPending = locked && pending;
  if (!waiting && !notice && !showPending) return null;

  return (
    <div className={styles.region} data-testid="qr-capture-banner">
      {waiting && (
        <div className={styles.banner} role="status">
          <span className={styles.message}>{QR_WAITING_MESSAGE}</span>
          <button type="button" className={styles.button} onClick={() => void qr.cancel()}>
            キャンセル
          </button>
        </div>
      )}
      {showPending && (
        <div className={styles.banner} role="status">
          <span className={styles.message}>{QR_PENDING_UNLOCK_MESSAGE}</span>
        </div>
      )}
      {notice && (
        <div className={`${styles.banner} ${styles.notice}`} role="alert">
          <span className={styles.message}>{notice}</span>
          <button
            type="button"
            className={styles.button}
            aria-label="案内を閉じる"
            onClick={qr.dismissNotice}
          >
            閉じる
          </button>
        </div>
      )}
    </div>
  );
}
