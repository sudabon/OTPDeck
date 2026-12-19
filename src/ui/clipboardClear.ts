import { parseClearDelay } from '../core/clearDelay';

async function replaceDocument(url: string) {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contexts.length) await chrome.offscreen.closeDocument();
  await chrome.offscreen.createDocument({
    url,
    reasons: [chrome.offscreen.Reason.CLIPBOARD],
    justification: 'コピーしたコードを指定秒数後にクリップボードから消去する',
  });
}

export async function scheduleClipboardClear(seconds: number): Promise<void> {
  if (seconds === 0) return;
  const hash = '#s=' + seconds;
  if (parseClearDelay(hash) === null) throw new RangeError('Invalid clipboard delay');
  const url = 'offscreen.html' + hash;
  await navigator.locks.request('totp-tree:clipboard-clear', async () => {
    try {
      await replaceDocument(url);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/single offscreen document|already exists/i.test(error.message)
      ) {
        throw error;
      }
      await replaceDocument(url);
    }
  });
}
