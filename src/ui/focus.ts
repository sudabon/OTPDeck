import { useLayoutEffect, useRef } from 'react';

const controls =
  'button, input:not([type="hidden"]), textarea, select, a[href], summary, [tabindex]';

export function focusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(controls)).filter((el) => {
    if (el.tabIndex < 0 || el.matches(':disabled') || el.closest('[hidden], [inert]')) return false;
    if (el.closest('details:not([open])') && !el.matches('summary')) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export function isFocusLost(): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  if (active instanceof HTMLElement) {
    return !active.isConnected || active.matches(':disabled');
  }
  return false;
}

export function useInitialFocus<T extends HTMLElement>(screen: string | boolean = true) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!screen || !root) return;
    const target =
      root.querySelector<HTMLElement>('[data-initial-focus]:not(:disabled)') ??
      root.querySelector<HTMLElement>(
        'input:not(:disabled, [type="hidden"]), textarea:not(:disabled)',
      ) ??
      focusable(root)[0];
    target?.focus();
  }, [screen]);
  return ref;
}
