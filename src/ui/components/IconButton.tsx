import type { ComponentPropsWithRef } from 'react';

type Props = Omit<ComponentPropsWithRef<'button'>, 'aria-label'> & {
  label: string;
  pressed?: boolean;
};

export function IconButton({ label, pressed, title = label, ...props }: Props) {
  return (
    <button
      type="button"
      {...props}
      aria-label={label}
      title={title}
      aria-pressed={pressed ?? props['aria-pressed']}
    />
  );
}
