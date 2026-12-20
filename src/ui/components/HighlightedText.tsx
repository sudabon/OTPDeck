import type { ReactNode } from 'react';
import { computeHighlightSegments } from '../highlight';

export function renderHighlightedText(text: string, query?: string | readonly string[]): ReactNode {
  if (!query || (typeof query === 'string' ? query.trim().length === 0 : query.length === 0)) {
    return text;
  }

  const segments = computeHighlightSegments(text, query);
  if (segments.length === 1 && !segments[0]!.highlighted) {
    return text;
  }

  return segments.map((segment, idx) =>
    segment.highlighted ? <mark key={idx}>{segment.text}</mark> : segment.text,
  );
}
