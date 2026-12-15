import { expect, type Page, type Worker } from '@playwright/test';

export const UNDO_SHORTCUT = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';

// キー操作やドロップで既にキューに入った保存を待ってから、変更がないことを検査する。
export async function waitForVaultWrites(panel: Page) {
  await panel.evaluate(() => navigator.locks.request('totp-tree-vault', () => undefined));
}

export async function getVaultRev(sw: Worker): Promise<number> {
  return sw.evaluate(async () => {
    const { vault } = await chrome.storage.local.get('vault');
    return (vault as { rev: number }).rev;
  });
}

export async function createFolderViaUi(panel: Page, name: string): Promise<void> {
  await panel.getByRole('button', { name: '追加' }).click();
  await panel.getByRole('menuitem', { name: 'フォルダ' }).click();
  const input = panel.getByTestId('create-folder-input');
  await expect(input).toBeVisible();
  await input.fill(name);
  await input.press('Enter');
  await expect(panel.getByTestId('create-folder-input')).toHaveCount(0);
  await expect(panel.getByTestId('folder-list')).toContainText(name);
}

let secretSeq = 0;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function nextUniqueBase32Secret(): string {
  secretSeq += 1;
  let n = secretSeq;
  let out = 'JBSWY3DP';
  for (let i = 0; i < 8; i++) {
    out += BASE32_ALPHABET[n % 32];
    n = Math.floor(n / 32);
  }
  return out;
}

export async function addEntryViaUi(
  panel: Page,
  name: string,
  options: { secret?: string } = {},
): Promise<void> {
  const secret = options.secret ?? nextUniqueBase32Secret();

  await panel.getByRole('button', { name: '追加' }).click();
  await panel.getByRole('menuitem', { name: '手動で追加' }).click();
  await panel.getByLabel('otpauth URI または Base32 シークレット').fill(secret);
  await panel.getByRole('button', { name: '次へ' }).click();
  const dialog = panel.getByRole('dialog', { name: '取り込み' });
  await expect(dialog).toBeVisible();
  await dialog.locator('#import-role').fill(name);
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByTestId('folder-list')).toContainText(name);
}

export async function setEditMode(panel: Page, enabled: boolean): Promise<void> {
  const btn = panel.getByRole('button', { name: '編集モード' });
  const pressed = (await btn.getAttribute('aria-pressed')) === 'true';
  if (pressed !== enabled) {
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', enabled ? 'true' : 'false');
  }
}

export async function getFolderListNames(panel: Page): Promise<string[]> {
  return panel.evaluate(() => {
    const list = document.querySelector('[data-testid="folder-list"]');
    if (!list) return [];
    const out: string[] = [];
    for (const child of Array.from(list.children)) {
      const nameEl =
        child.querySelector('[data-testid="folder-name"]') ??
        child.querySelector('[data-testid="entry-name"]');
      if (nameEl?.textContent) out.push(nameEl.textContent);
    }
    return out;
  });
}

export async function getRowIdByName(panel: Page, name: string): Promise<string> {
  const id = await panel.evaluate((targetName) => {
    const list = document.querySelector('[data-testid="folder-list"]');
    if (!list) return null;
    for (const child of Array.from(list.children)) {
      const nameEl =
        child.querySelector('[data-testid="folder-name"]') ??
        child.querySelector('[data-testid="entry-name"]');
      if (nameEl?.textContent === targetName) {
        const testId = child.getAttribute('data-testid') ?? '';
        return testId.replace(/^(folder|entry)-row-/, '');
      }
    }
    return null;
  }, name);
  if (!id) throw new Error(`Row not found by name: ${name}`);
  return id;
}

export async function openSecondPanelTab(
  context: import('@playwright/test').BrowserContext,
  extensionId: string,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByRole('searchbox', { name: '検索' })).toBeVisible();
  return page;
}
