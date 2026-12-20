import { parseClearDelay } from '../../src/core/clearDelay';
import { logger } from '../../src/logging/logger';
import { broadcast } from '../../src/messaging/types';

const seconds = parseClearDelay(location.hash);
if (seconds !== null) {
  setTimeout(() => {
    void (async () => {
      // フォーカスを持てない文書なので copy イベントで書き込み内容を指定する。
      let cleared = false;
      function clear(event: ClipboardEvent) {
        if (!event.clipboardData) return;
        event.clipboardData.setData('text/plain', '');
        event.preventDefault();
        cleared = true;
      }
      document.addEventListener('copy', clear, { once: true });
      try {
        if (document.execCommand('copy') && cleared) return;
      } catch (error) {
        logger.error(error);
      } finally {
        document.removeEventListener('copy', clear);
      }
      logger.warn('クリップボードの消去に失敗しました');
      await broadcast({ type: 'CLIPBOARD_CLEAR_FAILED' }).catch(logger.error);
    })().finally(() => {
      window.close();
    });
  }, seconds * 1000);
}
