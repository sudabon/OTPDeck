// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { Modal } from '../../../src/ui/dialogs/Modal';
import { createBrowseStore } from '../../../src/ui/store';

afterEach(cleanup);

test.each([false, true])(
  '初期フォーカス、双方向の循環、復帰（開いた要素を削除 %s）',
  async (removed) => {
    const user = userEvent.setup();
    const trigger = document.createElement('button');
    const alternative = document.createElement('button');
    document.body.append(trigger, alternative);
    trigger.focus();
    const view = render(
      <Modal browse={createBrowseStore()} label="テスト" className="" fallback={() => alternative}>
        <button>最初</button>
        <button>最後</button>
        <button disabled>無効</button>
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByText('最初'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByText('最後'));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText('最初'));
    if (removed) trigger.remove();
    view.unmount();
    await Promise.resolve();
    expect(document.activeElement).toBe(removed ? alternative : trigger);
    trigger.remove();
    alternative.remove();
  },
);

test('Esc による cancel は最上段だけを閉じる', () => {
  const browse = createBrowseStore();
  const lower = vi.fn();
  const top = vi.fn();
  browse.getState().pushOverlay({ id: '1', onClose: lower });
  browse.getState().pushOverlay({ id: '2', onClose: top });
  render(
    <Modal browse={browse} label="テスト" className="">
      <button>操作</button>
    </Modal>,
  );
  const event = new Event('cancel', { cancelable: true });
  fireEvent(screen.getByRole('dialog'), event);
  expect(event.defaultPrevented).toBe(true);
  expect(top).toHaveBeenCalledOnce();
  expect(lower).not.toHaveBeenCalled();
});
