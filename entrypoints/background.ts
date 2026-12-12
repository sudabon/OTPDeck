import { defineBackground } from 'wxt/utils/define-background';
import { installErrorHandlers } from '../src/logging/logger';

export default defineBackground(() => {
  installErrorHandlers();
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'open-panel' || tab?.windowId === undefined) return;

    // ユーザー操作として扱われるよう、await を挟まずに開く。
    void chrome.sidePanel.open({ windowId: tab.windowId });
  });
});
