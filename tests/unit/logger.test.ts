import { afterEach, expect, test, vi } from 'vitest';
import { installErrorHandlers, logger, reactErrorHandlers } from '../../src/logging/logger';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('未捕捉の例外と Promise の拒否をマスクし、既定の出力を止める', () => {
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  const target = new EventTarget();
  vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
  installErrorHandlers();
  const uri = 'otpauth://totp/alice?secret=short';
  for (const [type, data] of [
    ['error', { error: new Error(uri) }],
    ['error', { message: uri }],
    ['unhandledrejection', { reason: new Error(uri) }],
  ] as const) {
    const event = Object.assign(new Event(type, { cancelable: true }), data);
    expect(target.dispatchEvent(event)).toBe(false);
  }
  expect(output).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(output.mock.calls)).toContain('[REDACTED]');
  expect(JSON.stringify(output.mock.calls)).not.toMatch(/short|otpauth|alice/);
});

test.each(['onCaughtError', 'onUncaughtError', 'onRecoverableError'] as const)(
  'React の %s はマスクしたエラーだけを記録する',
  (handler) => {
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    reactErrorHandlers[handler](new Error('otpauth://totp/alice?secret=short'));
    expect(output).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: '[REDACTED]' }),
    );
    expect(JSON.stringify(output.mock.calls)).not.toMatch(/short|otpauth|alice/);
  },
);

test.each(['debug', 'info', 'warn', 'error'] as const)(
  '%s はすべての引数を伏せて出力する',
  (level) => {
    vi.stubEnv('PROD', false);
    const output = vi.spyOn(console, level).mockImplementation(() => {});
    const uri = 'otpauth://totp/Issuer:alice?secret=short';
    logger[level](
      'import',
      { password: 'hidden', secret: 'short' },
      'JBSWY3DPEHPK3PXP',
      '123456',
      new Error(uri),
    );
    expect(output).toHaveBeenCalledExactlyOnceWith(
      'import',
      { password: '[REDACTED]', secret: '[REDACTED]' },
      '[REDACTED]',
      '[REDACTED]',
      expect.objectContaining({ message: '[REDACTED]' }),
    );
    expect(JSON.stringify(output.mock.calls)).not.toMatch(
      /hidden|short|JBSWY|123456|otpauth|Issuer|alice/,
    );
  },
);

test.each(['debug', 'info', 'warn', 'error'] as const)('本番の %s 出力を制御する', (level) => {
  vi.stubEnv('PROD', true);
  const output = vi.spyOn(console, level).mockImplementation(() => {});
  logger[level]('123456');
  if (level === 'debug' || level === 'info') {
    expect(output).not.toHaveBeenCalled();
  } else {
    expect(output).toHaveBeenCalledExactlyOnceWith('[REDACTED]');
  }
});
