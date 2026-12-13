export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

export function computeHighlightSegments(
  text: string,
  query: string | readonly string[],
): HighlightSegment[] {
  if (text.length === 0) return [];

  const tokens = typeof query === 'string' ? tokenizeQuery(query) : query;

  if (tokens.length === 0) {
    return [{ text, highlighted: false }];
  }

  const lower = text.toLowerCase();

  // 単一トークン時はソート・マージを省く高速経路
  if (tokens.length === 1) {
    const token = tokens[0]!;
    const firstIdx = lower.indexOf(token);
    if (firstIdx === -1) {
      return [{ text, highlighted: false }];
    }
    const tokenLen = token.length;
    const segments: HighlightSegment[] = [];
    let cursor = 0;
    let idx = firstIdx;
    while (idx !== -1) {
      if (idx > cursor) {
        segments.push({ text: text.slice(cursor, idx), highlighted: false });
      }
      const end = idx + tokenLen;
      segments.push({ text: text.slice(idx, end), highlighted: true });
      cursor = end;
      idx = lower.indexOf(token, cursor);
    }
    if (cursor < text.length) {
      segments.push({ text: text.slice(cursor), highlighted: false });
    }
    return segments;
  }

  const ranges: Array<[number, number]> = [];

  for (const token of tokens) {
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(token, from);
      if (idx === -1) break;
      ranges.push([idx, idx + token.length]);
      from = idx + 1;
    }
  }

  if (ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [ranges[0]!];
  for (let i = 1; i < ranges.length; i++) {
    const [start, end] = ranges[i]!;
    const last = merged[merged.length - 1]!;
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), highlighted: false });
    }
    segments.push({ text: text.slice(start, end), highlighted: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }

  return segments;
}
