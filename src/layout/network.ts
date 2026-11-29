/**
 * Network layout: force-directed. Springs along links, repulsion between
 * boxes, a weak pull to the center, then overlap removal so boxes never
 * overlap. Deterministic: start positions come from a golden-angle spiral in
 * data order, turned by the seed; items with a stored position stay fixed.
 */
import type { Id, Point } from "../types";
import type { Item, Link, Placed } from "./item";
import type { Layout } from "./options";

/** A small seeded PRNG (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GAP = 16;

export function layoutNetwork(items: Item[], links: Link[], layout: Layout): Placed {
  const n = items.length;
  const index = new Map<Id, number>(items.map((it, i) => [it.id, i]));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const fixed = items.map((it) => it.fixed !== undefined);
  const radius = items.map((it) => Math.hypot(it.width, it.height) / 2);
  const k = layout.linkDistance;
  const rnd = random(layout.seed);
  const turn = rnd() * Math.PI * 2;

  // Start: fixed items at their position, the rest on a spiral around the fixed ones' center.
  let cx = 0;
  let cy = 0;
  const fixedCount = fixed.filter(Boolean).length;
  items.forEach((it, i) => {
    if (it.fixed) {
      xs[i] = it.fixed.x;
      ys[i] = it.fixed.y;
      cx += it.fixed.x / fixedCount;
      cy += it.fixed.y / fixedCount;
    }
  });
  const spacing = k * 0.5 + (radius.reduce((a, b) => a + b, 0) / Math.max(1, n)) * 0.8;
  let free = 0;
  items.forEach((it, i) => {
    if (it.fixed) return;
    const a = turn + free * 2.399963229728653;
    const r = spacing * Math.sqrt(free + (fixedCount ? 1 : 0));
    xs[i] = cx + r * Math.cos(a);
    ys[i] = cy + r * Math.sin(a);
    free++;
  });
  if (!free) return { centers: collect(items, xs, ys) };

  const pairs: [number, number][] = [];
  for (const [a, b] of links) {
    const i = index.get(a);
    const j = index.get(b);
    if (i !== undefined && j !== undefined && i !== j) pairs.push([i, j]);
  }

  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const iterations = layout.iterations;
  const strength = layout.repulsion;
  for (let step = 0; step < iterations; step++) {
    const temperature = k * (1 - step / iterations) + 1;
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ex = xs[i] - xs[j];
        let ey = ys[i] - ys[j];
        let d = Math.hypot(ex, ey);
        if (d < 1e-6) {
          ex = rnd() - 0.5;
          ey = rnd() - 0.5;
          d = Math.hypot(ex, ey);
        }
        const gap = Math.max(1, d - radius[i] - radius[j]);
        // Repulsion fades out at 4 × the link distance, so far-apart parts don't push each other away.
        const fade = 1 - gap / (4 * k);
        if (fade <= 0) continue;
        const f = ((strength * k * k) / gap / d) * fade;
        dx[i] += ex * f;
        dy[i] += ey * f;
        dx[j] -= ex * f;
        dy[j] -= ey * f;
      }
    }
    for (const [i, j] of pairs) {
      const ex = xs[j] - xs[i];
      const ey = ys[j] - ys[i];
      const d = Math.max(1e-6, Math.hypot(ex, ey));
      // Fruchterman–Reingold: attraction gap²/k balances repulsion k²/gap at gap = k.
      const gap = d - radius[i] - radius[j];
      const f = (gap * Math.abs(gap)) / k / d;
      dx[i] += ex * f;
      dy[i] += ey * f;
      dx[j] -= ex * f;
      dy[j] -= ey * f;
    }
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      dx[i] -= (xs[i] - cx) * 0.05;
      dy[i] -= (ys[i] - cy) * 0.05;
      const len = Math.hypot(dx[i], dy[i]);
      if (len > 0) {
        const move = Math.min(len, temperature);
        xs[i] += (dx[i] / len) * move;
        ys[i] += (dy[i] / len) * move;
      }
    }
  }
  removeOverlaps(items, xs, ys, fixed);
  return { centers: collect(items, xs, ys) };
}

/** Pushes overlapping boxes apart along the axis of least overlap; fixed boxes don't move. */
export function removeOverlaps(items: Item[], xs: Float64Array, ys: Float64Array, fixed: boolean[]): void {
  const n = items.length;
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (fixed[i] && fixed[j]) continue;
        const a = items[i];
        const b = items[j];
        const ax0 = xs[i] - a.ax;
        const ay0 = ys[i] - a.ay;
        const bx0 = xs[j] - b.ax;
        const by0 = ys[j] - b.ay;
        const ox = Math.min(ax0 + a.width, bx0 + b.width) - Math.max(ax0, bx0) + GAP;
        const oy = Math.min(ay0 + a.height, by0 + b.height) - Math.max(ay0, by0) + GAP;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const share = fixed[i] ? [0, 1] : fixed[j] ? [1, 0] : [0.5, 0.5];
        if (ox < oy) {
          const sign = ax0 + a.width / 2 < bx0 + b.width / 2 || (ax0 + a.width / 2 === bx0 + b.width / 2 && i < j) ? -1 : 1;
          xs[i] += sign * ox * share[0];
          xs[j] -= sign * ox * share[1];
        } else {
          const sign = ay0 + a.height / 2 < by0 + b.height / 2 || (ay0 + a.height / 2 === by0 + b.height / 2 && i < j) ? -1 : 1;
          ys[i] += sign * oy * share[0];
          ys[j] -= sign * oy * share[1];
        }
      }
    }
    if (!moved) break;
  }
}

function collect(items: Item[], xs: Float64Array, ys: Float64Array): Map<Id, Point> {
  const centers = new Map<Id, Point>();
  items.forEach((it, i) => centers.set(it.id, { x: Math.round(xs[i] * 10) / 10, y: Math.round(ys[i] * 10) / 10 }));
  return centers;
}
