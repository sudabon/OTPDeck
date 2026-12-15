// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { Toast } from '../../../src/ui/components/Toast';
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

test('モーダル表示中は Toast が最前面の dialog 内に描画され、閉じると元の位置に戻る', () => {
  const browse = createBrowseStore();
  const action = vi.fn();
  const { rerender, container } = render(
    <div>
      <Toast browse={browse} />
      <Modal browse={browse} label="親モーダル" className="">
        <button>親ボタン</button>
      </Modal>
    </div>,
  );
  act(() => {
    browse.getState().showToast({
      message: '通知テスト',
      action: { label: '実行', onAction: action },
    });
  });

  const parentDialog = screen.getByRole('dialog', { name: '親モーダル' });
  expect(parentDialog.contains(screen.getByTestId('toast'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '実行' }));
  expect(action).toHaveBeenCalledOnce();

  // 子モーダルが重なると、Toast は最前面の子 dialog 内に移る
  rerender(
    <div>
      <Toast browse={browse} />
      <Modal browse={browse} label="親モーダル" className="">
        <button>親ボタン</button>
      </Modal>
      <Modal browse={browse} label="子モーダル" className="">
        <button>子ボタン</button>
      </Modal>
    </div>,
  );
  act(() => {
    browse.getState().showToast({ message: '子通知' });
  });
  const childDialog = screen.getByRole('dialog', { name: '子モーダル' });
  expect(childDialog.contains(screen.getByTestId('toast'))).toBe(true);
  expect(parentDialog.contains(screen.getByTestId('toast'))).toBe(false);

  // モーダルがすべて閉じると通常ツリーに戻る
  rerender(
    <div>
      <Toast browse={browse} />
    </div>,
  );
  expect(container.contains(screen.getByTestId('toast'))).toBe(true);
});
