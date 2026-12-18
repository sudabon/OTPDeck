import { localDate } from '../../src/core/exportLabel';
import { logger } from '../../src/logging/logger';
import {
  isMsg,
  isFromExtensionPage,
  type PrintJob,
  type PrintJobResponse,
} from '../../src/messaging/types';
import { renderQrSvg } from '../../src/qr/render';

function draw(job: PrintJob) {
  const time = localDate(new Date(job.exportedAt)).minute;
  for (let i = 0; i < job.items.length; i += 12) {
    const section = document.createElement('section');
    const heading = document.createElement('h1');
    heading.textContent = 'このシートは秘密情報です。保管場所に注意してください';
    const grid = document.createElement('main');
    section.append(heading, grid);
    for (const item of job.items.slice(i, i + 12)) {
      const box = document.createElement('article');
      box.append(renderQrSvg(item.uri));
      for (const text of [item.path, 'issuer: ' + item.issuer, 'account: ' + item.account, time]) {
        const line = document.createElement('div');
        line.textContent = text;
        box.append(line);
      }
      if (item.nonStandard) {
        const note = document.createElement('small');
        note.textContent = '一部の認証アプリはこの設定に対応していません';
        box.append(note);
      }
      grid.append(box);
    }
    document.body.append(section);
  }
  for (const line of document.querySelectorAll('article div')) {
    if (line instanceof HTMLElement && line.scrollWidth > line.clientWidth)
      line.style.fontSize = (9 * line.clientWidth) / line.scrollWidth + 'pt';
  }
}
export async function startPrint(jobId: string | null) {
  let cleared = false;
  let timer: ReturnType<typeof setTimeout>;
  const sessionChanged = chrome.storage?.session?.onChanged;
  function receive(msg: unknown, sender: chrome.runtime.MessageSender) {
    if (isFromExtensionPage(sender) && isMsg(msg) && msg.type === 'VAULT_LOCKED') clear();
  }
  function onSessionChanged(changes: Record<string, chrome.storage.StorageChange>) {
    if (changes.dek && changes.dek.newValue === undefined) clear();
  }
  function clear() {
    cleared = true;
    clearTimeout(timer);
    chrome.runtime.onMessage.removeListener(receive);
    sessionChanged?.removeListener(onSessionChanged);
    window.removeEventListener('afterprint', clear);
    document.body.replaceChildren('このタブを閉じてください');
  }
  chrome.runtime.onMessage.addListener(receive);
  sessionChanged?.addListener(onSessionChanged);
  window.addEventListener('afterprint', clear);
  let received = false;
  try {
    const result: PrintJobResponse | undefined = jobId
      ? await chrome.runtime.sendMessage({ type: 'GET_PRINT_JOB', jobId })
      : undefined;
    if (cleared) return;
    if (!result?.ok) {
      clear();
      document.body.replaceChildren('印刷データがありません。サイドパネルからやり直してください');
      return;
    }
    received = true;
    document.body.replaceChildren();
    draw(result.job);
    timer = setTimeout(clear, 300000);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!cleared) window.print();
      }),
    );
  } catch (error) {
    logger.error(error);
    if (!cleared) {
      clear();
      document.body.replaceChildren(
        received
          ? '印刷用シートを描画できませんでした。サイドパネルからやり直してください'
          : '印刷データがありません。サイドパネルからやり直してください',
      );
    }
  }
}
