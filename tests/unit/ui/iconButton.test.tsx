// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { IconButton } from '../../../src/ui/components/IconButton';

// @ts-expect-error アイコンだけのボタンには名前が必須
const unnamed = <IconButton>×</IconButton>;

test('アイコンボタンに名前と押下状態がある', () => {
  expect(unnamed.props.label).toBeUndefined();
  render(
    <IconButton label="編集モード" pressed>
      ✎
    </IconButton>,
  );
  const button = screen.getByRole('button', { name: '編集モード', pressed: true });
  expect(button.title).toBe('編集モード');
});
