import { Modal } from './Modal';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { logger } from '../../logging/logger';
import { LOCK_FAILED_MESSAGE, type PanelStore } from '../store';
import { useInitialFocus } from '../focus';
import styles from './ExportFrame.module.css';
export function ExportFrame({
  store,
  title,
  children,
  close,
  screen = false,
}: {
  store: PanelStore;
  title: string;
  children: ReactNode;
  close: () => boolean | void;
  /** バックアップのように画面として開くときだけ、画面の初期フォーカス（最初の入力欄）を当てる。
   * 文字列を渡すとその値が変わるたびに初期フォーカスを当て直す。
   * QRエクスポートは Modal の「最初の操作対象」に任せ、← → を入力欄に奪わせない。 */
  screen?: boolean | string;
}) {
  const ref = useRef(close);
  const screenRef = useInitialFocus<HTMLElement>(screen === true ? title : screen);
  useLayoutEffect(() => {
    ref.current = close;
  });
  useLayoutEffect(() => {
    const browse = store.browse.getState();
    browse.pushOverlay({ id: 'export', onClose: () => ref.current() });
    return () => browse.removeOverlay('export');
  }, [store]);
  return (
    <Modal browse={store.browse} className={styles.shade} label={title}>
      <section ref={screenRef} className={styles.frame}>
        <header>
          <strong>{title}</strong>
          <button
            onClick={() =>
              void store.lockNow().catch((error) => {
                logger.error(error);
                if (store.getSnapshot().status === 'unlocked') {
                  store.browse.getState().showToast({
                    message: LOCK_FAILED_MESSAGE,
                    tone: 'error',
                    durationMs: 4000,
                  });
                }
              })
            }
          >
            ロック
          </button>
          <button onClick={close}>閉じる</button>
        </header>
        {children}
      </section>
    </Modal>
  );
}
