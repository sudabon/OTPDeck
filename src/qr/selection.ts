import type { Rect } from '../messaging/types';

export const MIN_SELECTION_PX = 20;

export interface Point {
  x: number;
  y: number;
}

// ドラッグの向きによらず、左上と幅・高さで表す。
export function normalizeRect(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x),
    h: Math.abs(end.y - start.y),
  };
}

// 幅か高さのどちらかが 20 CSS px 未満なら小さすぎる（20 ちょうどは確定）。
export function isTooSmall(rect: Rect): boolean {
  return rect.w < MIN_SELECTION_PX || rect.h < MIN_SELECTION_PX;
}
