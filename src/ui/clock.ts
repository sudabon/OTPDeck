import { createStore } from 'zustand/vanilla';

export interface ClockState {
  nowMs: number;
  running: boolean;
  hidden: boolean;
  start: () => void;
  stop: () => void;
  tickNow: () => void;
  setHidden: (hidden: boolean) => void;
  attachVisibility: (doc: Document) => () => void;
  hasPendingTimer: () => boolean;
}

const BOUNDARY_BUFFER_MS = 5;

export function delayUntilNextSecond(nowMs: number): number {
  const remainder = ((nowMs % 1000) + 1000) % 1000;
  return 1000 - remainder + BOUNDARY_BUFFER_MS;
}

export function createClockStore(now: () => number = () => Date.now()) {
  let timerId: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  return createStore<ClockState>((set, get) => {
    function scheduleNext() {
      clearTimer();
      const { running, hidden } = get();
      if (!running || hidden) return;
      const delay = delayUntilNextSecond(now());
      timerId = setTimeout(() => {
        timerId = null;
        if (!get().running || get().hidden) return;
        set({ nowMs: now() });
        scheduleNext();
      }, delay);
    }

    return {
      nowMs: now(),
      running: false,
      hidden: false,

      start() {
        set({ running: true, nowMs: now() });
        scheduleNext();
      },

      stop() {
        clearTimer();
        set({ running: false });
      },

      tickNow() {
        set({ nowMs: now() });
        if (get().running && !get().hidden) {
          scheduleNext();
        }
      },

      setHidden(hidden: boolean) {
        if (get().hidden === hidden) return;
        set({ hidden });
        if (hidden) {
          clearTimer();
        } else if (get().running) {
          set({ nowMs: now() });
          scheduleNext();
        }
      },

      attachVisibility(doc: Document) {
        const update = () => {
          get().setHidden(doc.visibilityState === 'hidden');
        };
        update();
        doc.addEventListener('visibilitychange', update);
        return () => {
          doc.removeEventListener('visibilitychange', update);
        };
      },

      hasPendingTimer() {
        return timerId !== null;
      },
    };
  });
}

export type ClockStore = ReturnType<typeof createClockStore>;
