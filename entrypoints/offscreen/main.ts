import { parseClearDelay } from '../../src/core/clearDelay';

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
    document.execCommand('copy');
  }, seconds * 1000);
}
