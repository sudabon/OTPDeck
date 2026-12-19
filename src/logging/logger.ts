import { redact } from '../core/redact';

export const logger = {
  debug(...args: unknown[]) {
    if (!import.meta.env.PROD) console.debug(...args.map(redact));
  },
  info(...args: unknown[]) {
    if (!import.meta.env.PROD) console.info(...args.map(redact));
  },
  warn(...args: unknown[]) {
    console.warn(...args.map(redact));
  },
  error(...args: unknown[]) {
    console.error(...args.map(redact));
  },
};

// React の第2引数（コンポーネントスタック等）をそのまま出力しない。
function reportReactError(error: unknown) {
  logger.error(error);
}

export const reactErrorHandlers = {
  onCaughtError: reportReactError,
  onUncaughtError: reportReactError,
  onRecoverableError: reportReactError,
};

export function installErrorHandlers() {
  globalThis.addEventListener('error', (event) => {
    event.preventDefault();
    logger.error(event.error ?? event.message);
  });
  globalThis.addEventListener('unhandledrejection', (event) => {
    event.preventDefault();
    logger.error(event.reason);
  });
}
