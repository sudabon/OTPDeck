import { parseClearDelay } from '../../src/core/clearDelay';
import { logger } from '../../src/logging/logger';

const seconds = parseClearDelay(location.hash);
if (seconds !== null) {
  setTimeout(() => {
    // フォーカスを持てない文書なので copy イベントで書き込み内容を指定する。
    document.addEventListener(
      'copy',
      (event) => {
        event.clipboardData?.setData('text/plain', '');
        event.preventDefault();
      },
      { once: true },
    );
    if (!document.execCommand('copy')) {
      logger.warn('クリップボードの消去に失敗しました');
    }
  }, seconds * 1000);
}
