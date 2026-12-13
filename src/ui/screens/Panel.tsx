import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { QrCaptureBanner } from '../components/QrCaptureBanner';
import type { QrCaptureController } from '../qrCapture';
import type { PanelStore } from '../store';
import { Browse } from './Browse';
import { PasswordForm } from './PasswordForm';
import styles from './panel.module.css';

export function Panel({ store, qr }: { store: PanelStore; qr?: QrCaptureController }) {
  const { status, notice } = useSyncExternalStore(store.subscribe, store.getSnapshot);

  // ロック中なども含め、ファイルドロップで拡張ページが遷移しないように既定動作を抑止する
  useEffect(() => {
    const prevent = (event: DragEvent) => {
      event.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const headerActions = useMemo(
    () => (qr ? { onQrCapture: () => void qr.startFromButton() } : undefined),
    [qr],
  );

  return (
    <div className={styles.root}>
      {qr && <QrCaptureBanner qr={qr} locked={status !== 'unlocked'} />}
      <div className={styles.screen}>
        {status === 'unlocked' ? (
          <Browse store={store} headerActions={headerActions} />
        ) : (
          <main className={styles.panel}>
            <div className={styles.content}>
              {notice && <p role="status">{notice}</p>}
              {status === 'loading' && <p role="status">読み込み中…</p>}
              {status === 'unsupported' && (
                <p role="alert">このボールトの形式には対応していません。</p>
              )}
              {status === 'setup' && <PasswordForm mode="setup" submit={store.setup} />}
              {status === 'locked' && <PasswordForm mode="unlock" submit={store.unlock} />}
            </div>
          </main>
        )}
      </div>
    </div>
  );
}
