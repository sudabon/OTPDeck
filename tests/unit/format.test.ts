import { expect, test } from 'vitest';
import {
  codePlaceholder,
  formatCopyToastMessage,
  formatEntryCopyLabel,
  formatEntryFullPath,
  formatFolderOpenLabel,
  formatNextCodeCopyLabel,
  formatPath,
  splitCode,
} from '../../src/ui/format';

test('コードの分割（6桁 3+3、7桁 4+3、8桁 4+4）', () => {
  expect(splitCode('123456')).toEqual(['123', '456']);
  expect(splitCode('1234567')).toEqual(['1234', '567']);
  expect(splitCode('12345678')).toEqual(['1234', '5678']);
  expect(codePlaceholder(6)).toEqual(['•••', '•••']);
  expect(codePlaceholder(7)).toEqual(['••••', '•••']);
  expect(codePlaceholder(8)).toEqual(['••••', '••••']);
});

test('パスとアクセシブルな名前・トースト文言の生成', () => {
  expect(formatPath(['サービスA', 'prod'])).toBe('サービスA / prod');
  expect(formatPath([])).toBe('');

  expect(formatEntryFullPath(['サービスA', 'prod'], 'admin')).toBe('サービスA / prod / admin');
  expect(formatEntryFullPath([], 'personal')).toBe('personal');

  expect(formatEntryCopyLabel(['サービスA', 'prod'], 'admin')).toBe(
    'サービスA prod admin のコードをコピー',
  );
  expect(formatEntryCopyLabel([], 'personal')).toBe('personal のコードをコピー');

  expect(formatNextCodeCopyLabel(['サービスA', 'prod'], 'admin')).toBe(
    'サービスA prod admin の次のコードをコピー',
  );

  expect(formatFolderOpenLabel('サービスA')).toBe('サービスA を開く');

  expect(formatCopyToastMessage(['サービスA', 'prod'], 'admin', 'current')).toBe(
    'コピーしました: サービスA / prod / admin',
  );
  expect(formatCopyToastMessage([], 'personal', 'current')).toBe('コピーしました: personal');
  expect(formatCopyToastMessage(['サービスA', 'stg'], 'admin', 'next')).toBe(
    '次のコードをコピーしました: サービスA / stg / admin',
  );
  expect(formatCopyToastMessage([], 'personal', 'next')).toBe(
    '次のコードをコピーしました: personal',
  );
});
