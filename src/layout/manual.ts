/**
 * Manual layout: items at their stored position; items without one in a grid
 * to the right of the positioned ones, in data order.
 */
import type { Id, Point } from "../types";
import type { Item, Placed } from "./item";

const GAP = 24;

export function layoutManual(items: Item[]): Placed {
  const centers = new Map<Id, Point>();
  let right = -Infinity;
  let top = Infinity;
  for (const it of items) {
    if (!it.fixed) continue;
    centers.set(it.id, it.fixed);
    right = Math.max(right, it.fixed.x - it.ax + it.width);
    top = Math.min(top, it.fixed.y - it.ay);
  }
  const rest = items.filter((it) => !it.fixed);
  if (!rest.length) return { centers };
  const startX = Number.isFinite(right) ? right + GAP * 2 : 0;
  const startY = Number.isFinite(top) ? top : 0;
  const cols = Math.ceil(Math.sqrt(rest.length));
  const cellW = Math.max(...rest.map((it) => it.width)) + GAP;
  const cellH = Math.max(...rest.map((it) => it.height)) + GAP;
  rest.forEach((it, i) => {
    const x = startX + (i % cols) * cellW;
    const y = startY + Math.floor(i / cols) * cellH;
    centers.set(it.id, { x: x + it.ax, y: y + it.ay });
  });
  return { centers };
}
