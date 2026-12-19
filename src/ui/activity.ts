import { logger } from '../logging/logger';
import { broadcast } from '../messaging/types';

type ActivityDocument = Pick<
  Document,
  'visibilityState' | 'addEventListener' | 'removeEventListener'
>;

function getDocument(target: EventTarget): ActivityDocument | null {
  if ('document' in target) {
    const doc = (target as { document?: unknown }).document;
    if (doc && typeof (doc as EventTarget).addEventListener === 'function') {
      return doc as ActivityDocument;
    }
  }
  return null;
}

export function trackActivity(
  target: EventTarget,
  send = broadcast,
  doc: ActivityDocument | null = getDocument(target),
) {
  const events = ['pointerdown', 'keydown', 'wheel'];
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function notify() {
    timer = undefined;
    next = Date.now() + 10_000;
    void send({ type: 'ACTIVITY' }).catch(() => logger.warn('ACTIVITY を送信できませんでした'));
  }
  function activity() {
    if (timer !== undefined) return;
    const delay = next - Date.now();
    if (delay <= 0) notify();
    else timer = setTimeout(notify, delay);
  }
  function flush() {
    if (timer === undefined) return;
    clearTimeout(timer);
    notify();
  }
  function onVisibilityChange() {
    if (doc?.visibilityState === 'hidden') flush();
  }
  for (const event of events)
    target.addEventListener(event, activity, { capture: true, passive: true });
  target.addEventListener('pagehide', flush);
  doc?.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    clearTimeout(timer);
    timer = undefined;
    for (const event of events) target.removeEventListener(event, activity, { capture: true });
    target.removeEventListener('pagehide', flush);
    doc?.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
