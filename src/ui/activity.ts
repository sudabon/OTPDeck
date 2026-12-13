import { broadcast } from '../messaging/types';

export function trackActivity(target: EventTarget, send = broadcast) {
  const events = ['pointerdown', 'keydown', 'wheel'];
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function notify() {
    timer = undefined;
    next = Date.now() + 10_000;
    void send({ type: 'ACTIVITY' });
  }
  function activity() {
    if (timer !== undefined) return;
    const delay = next - Date.now();
    if (delay <= 0) notify();
    else timer = setTimeout(notify, delay);
  }
  for (const event of events)
    target.addEventListener(event, activity, { capture: true, passive: true });
  return () => {
    clearTimeout(timer);
    for (const event of events) target.removeEventListener(event, activity, true);
  };
}
