// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Panel } from '../../../src/ui/screens/Panel';
import { createPanelStore } from '../../../src/ui/store';
import { fakeLock, fakeStorage } from '../fakeStorage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('jsdom 環境で Panel コンポーネントを描画できる', () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const store = createPanelStore({ local, session, withLock, notify: vi.fn(async () => {}) });

  render(<Panel store={store} />);
  expect(screen.getByRole('status').textContent).toBe('読み込み中…');
});
