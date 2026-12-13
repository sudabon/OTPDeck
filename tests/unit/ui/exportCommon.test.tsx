// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, expect, vi } from 'vitest';
import { ExportPrompt, prompts } from '../../../src/ui/dialogs/ExportPrompt';
import { saveBlob } from '../../../src/ui/download';
import { createUnlockedHarness } from './helpers';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test.each(Object.keys(prompts) as (keyof typeof prompts)[])('%s は毎回照合', async (action) => {
  const { store } = await createUnlockedHarness();
  store.verifyPassword = vi.fn(async (p) => p === 'ok');
  const confirm = vi.fn();
  for (let n = 0; n < 2; n++) {
    const view = render(
      <ExportPrompt action={action} store={store} onConfirm={confirm} onCancel={vi.fn()} />,
    );
    for (const value of ['no', 'ok']) {
      fireEvent.change(screen.getByLabelText('マスターパスワード'), { target: { value } });
      await act(async () => {
        fireEvent.click(screen.getByText('確認'));
      });
      expect(confirm).toHaveBeenCalledTimes(n + Number(value === 'ok'));
    }
    view.unmount();
  }
});
function urls() {
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
}
test('保存した次のタスクで解放', () => {
  vi.useFakeTimers();
  const click = urls();
  saveBlob(new Blob(), 'x.txt');
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect(click.mock.contexts[0]).toMatchObject({ download: 'x.txt' });
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  vi.runOnlyPendingTimers();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
});
test('印刷データは正しいページに一度だけ渡し、期限とロックで削除', async () => {
  const { store } = await createUnlockedHarness();
  const create = vi.fn();
  Object.assign(chrome, { tabs: { create } });
  vi.useFakeTimers();
  const job = { items: [], exportedAt: 1 };
  const reply = vi.fn();
  async function open() {
    await store.printJobs.open(job);
    const url = create.mock.lastCall![0].url;
    expect([...new URL(url).searchParams.keys()]).toEqual(['job']);
    return (sender = url) =>
      store.printJobs.receive(
        new URL(url).searchParams.get('job')!,
        { id: 'self', url: sender },
        reply,
      );
  }
  const first = await open();
  first('chrome-extension://self/other');
  expect(reply).not.toHaveBeenCalled();
  first();
  first();
  expect(reply).toHaveBeenCalledExactlyOnceWith({ ok: true, job });
  const expired = await open();
  vi.advanceTimersByTime(60000);
  expired();
  const last = await open();
  urls();
  saveBlob(new Blob(), 'test');
  store.browse.setState({
    backupOpen: true,
    qrExport: {
      mode: 'single',
      targets: ['x'],
      index: 0,
      labelOverrides: {},
      deadline: 1,
      envPrefix: false,
    },
  });
  const confirm = vi.fn();
  store.verifyPassword = vi.fn(async () => true);
  render(<ExportPrompt store={store} action="print" onConfirm={confirm} onCancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('マスターパスワード'), { target: { value: 'ok' } });
  await act(async () => {
    fireEvent.click(screen.getByText('確認'));
    store.lockLocal();
  });
  last();
  expect(reply).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  expect(store.browse.getState()).toMatchObject({
    backupOpen: false,
    qrExport: null,
    overlayStack: [],
  });
  expect(confirm).not.toHaveBeenCalled();
});
