export function splitCode(code: string): [string, string] {
  const splitAt = Math.ceil(code.length / 2);
  return [code.slice(0, splitAt), code.slice(splitAt)];
}

export function codePlaceholder(digits: 6 | 7 | 8): [string, string] {
  return splitCode('•'.repeat(digits));
}

export function formatPath(path: readonly string[]): string {
  return path.join(' / ');
}

export function formatEntryFullPath(path: readonly string[], name: string): string {
  return path.length > 0 ? `${path.join(' / ')} / ${name}` : name;
}

export function formatEntryCopyLabel(path: readonly string[], name: string): string {
  return `${[...path, name].join(' ')} のコードをコピー`;
}

export function formatNextCodeCopyLabel(path: readonly string[], name: string): string {
  return `${[...path, name].join(' ')} の次のコードをコピー`;
}

export function formatFolderOpenLabel(name: string): string {
  return `${name} を開く`;
}

export function formatCopyToastMessage(
  path: readonly string[],
  name: string,
  kind: 'current' | 'next',
): string {
  const target = formatEntryFullPath(path, name);
  return kind === 'next' ? `次のコードをコピーしました: ${target}` : `コピーしました: ${target}`;
}
