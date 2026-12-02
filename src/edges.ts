/**
 * Edge routing: paths between placed frames, arrows at their ends, and the
 * label point. Pure geometry, so it is tested without a DOM.
 */
import { axis } from "./layout/item";
import type { TreeInfo } from "./layout/hierarchy";
import type { ResolvedShape } from "./shapes";
import type { ArrowKind, Point, Routing } from "./types";

/** A placed node frame: its center and size. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: ResolvedShape;
}

export type Route = { kind: "poly"; points: Point[] } | { kind: "cubic"; points: [Point, Point, Point, Point] };

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const len = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point): Point => {
  const l = len(a);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 };
};
const perp = (a: Point): Point => ({ x: -a.y, y: a.x });

const rectOf = (f: Frame) => ({ x: f.x - f.width / 2, y: f.y - f.height / 2, width: f.width, height: f.height });

/** Where a line from the frame's center towards `toward` leaves its outline. */
export function boundaryPoint(f: Frame, toward: Point): Point {
  const d = sub(toward, f);
  if (len(d) < 1e-9) return { x: f.x, y: f.y };
  const b = f.shape.boundary(f.width, f.height, d.x, d.y);
  return { x: f.x + b.x, y: f.y + b.y };
}

/** A tree edge from a parent to a child in a hierarchy: a bus for rows and grids, a spine for columns and hanging children. */
export function treeRoute(parent: Frame, child: Frame, info: TreeInfo): Route {
  const ax = axis(info.direction);
  const p = ax.rectToL(rectOf(parent));
  const c = ax.rectToL(rectOf(child));
  const pt = (cc: number, m: number) => ax.fromL(cc, m);
  if (info.arrangement === "column") {
    const sc = p.c + Math.min(info.indent / 2, p.W / 2);
    const start = { c: sc, m: p.m + p.H };
    const end = { c: c.c, m: c.m + c.H / 2 };
    return { kind: "poly", points: [pt(start.c, start.m), pt(start.c, end.m), pt(end.c, end.m)] };
  }
  if (info.arrangement === "both" || info.arrangement === "left" || info.arrangement === "right") {
    // Down the spine from the parent's center, then across to the child's near side.
    const sc = p.c + p.W / 2;
    const end = { c: c.c + c.W / 2 < sc ? c.c + c.W : c.c, m: c.m + c.H / 2 };
    return { kind: "poly", points: [pt(sc, p.m + p.H), pt(sc, end.m), pt(end.c, end.m)] };
  }
  const start = { c: p.c + p.W / 2, m: p.m + p.H };
  const end = { c: c.c + c.W / 2, m: c.m };
  const mid = (start.m + end.m) / 2;
  return { kind: "poly", points: [pt(start.c, start.m), pt(start.c, mid), pt(end.c, mid), pt(end.c, end.m)] };
}

/** An edge between two frames. `bow` spreads parallel edges apart (px, perpendicular). */
export function route(a: Frame, b: Frame, routing: Routing, bow = 0): Route {
  if (routing === "orthogonal") {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const gapX = Math.abs(dx) - (a.width + b.width) / 2;
    const gapY = Math.abs(dy) - (a.height + b.height) / 2;
    if (gapX > gapY) {
      const sx = Math.sign(dx) || 1;
      const start = { x: a.x + (sx * a.width) / 2, y: a.y + bow };
      const end = { x: b.x - (sx * b.width) / 2, y: b.y + bow };
      const midX = (start.x + end.x) / 2;
      return { kind: "poly", points: [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end] };
    }
    const sy = Math.sign(dy) || 1;
    const start = { x: a.x + bow, y: a.y + (sy * a.height) / 2 };
    const end = { x: b.x + bow, y: b.y - (sy * b.height) / 2 };
    const midY = (start.y + end.y) / 2;
    return { kind: "poly", points: [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end] };
  }
  const dir = unit(sub(b, a));
  const n = perp(dir);
  if (routing === "straight" && bow === 0) {
    return { kind: "poly", points: [boundaryPoint(a, b), boundaryPoint(b, a)] };
  }
  // Curved (or a bowed straight edge): leave towards the bow, so parallel edges separate.
  const aim = mul(n, bow * 1.5);
  const start = boundaryPoint(a, add(b, aim));
  const end = boundaryPoint(b, add(a, aim));
  const d = sub(end, start);
  let c1: Point;
  let c2: Point;
  if (routing === "curved") {
    if (Math.abs(d.x) >= Math.abs(d.y)) {
      c1 = { x: start.x + d.x / 2, y: start.y };
      c2 = { x: start.x + d.x / 2, y: end.y };
    } else {
      c1 = { x: start.x, y: start.y + d.y / 2 };
      c2 = { x: end.x, y: start.y + d.y / 2 };
    }
  } else {
    c1 = add(start, mul(d, 1 / 3));
    c2 = add(start, mul(d, 2 / 3));
  }
  c1 = add(c1, mul(n, bow));
  c2 = add(c2, mul(n, bow));
  return { kind: "cubic", points: [start, c1, c2, end] };
}

export function reverse(r: Route): Route {
  return r.kind === "poly" ? { kind: "poly", points: [...r.points].reverse() } : { kind: "cubic", points: [r.points[3], r.points[2], r.points[1], r.points[0]] };
}

/** The end point and the direction of travel there. */
export function endOf(r: Route): { tip: Point; dir: Point } {
  const p = r.points;
  const tip = p[p.length - 1];
  for (let i = p.length - 2; i >= 0; i--) {
    const d = sub(tip, p[i]);
    if (len(d) > 1e-6) return { tip, dir: unit(d) };
  }
  return { tip, dir: { x: 1, y: 0 } };
}

/** Moves the route's end back by `by` px along its last direction (to make room for an arrow). */
export function shortenEnd(r: Route, by: number): Route {
  if (by <= 0) return r;
  const { dir } = endOf(r);
  const back = mul(dir, -by);
  if (r.kind === "poly") {
    const points = [...r.points];
    const last = points.length - 1;
    if (len(sub(points[last], points[last - 1])) > by) points[last] = add(points[last], back);
    return { kind: "poly", points };
  }
  const [p0, p1, p2, p3] = r.points;
  return { kind: "cubic", points: [p0, p1, add(p2, back), add(p3, back)] };
}

const f = (n: number) => String(Math.round(n * 10) / 10);
const pt = (p: Point) => `${f(p.x)} ${f(p.y)}`;

export function routePath(r: Route): string {
  if (r.kind === "poly") return `M ${r.points.map(pt).join(" L ")}`;
  const [p0, p1, p2, p3] = r.points;
  return `M ${pt(p0)} C ${pt(p1)} ${pt(p2)} ${pt(p3)}`;
}

/** The point halfway along the route, for its label. */
export function midpoint(r: Route): Point {
  if (r.kind === "cubic") {
    const [p0, p1, p2, p3] = r.points;
    return { x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 };
  }
  const p = r.points;
  let total = 0;
  for (let i = 1; i < p.length; i++) total += len(sub(p[i], p[i - 1]));
  let left = total / 2;
  for (let i = 1; i < p.length; i++) {
    const seg = len(sub(p[i], p[i - 1]));
    if (seg >= left && seg > 0) return add(p[i - 1], mul(sub(p[i], p[i - 1]), left / seg));
    left -= seg;
  }
  return p[0];
}

export const arrowSize = (strokeWidth: number) => 8 + strokeWidth * 2;

/** How far the line stops short of the end for an arrow. */
export const arrowInset = (kind: ArrowKind, size: number) => (kind === "arrow" || kind === "diamond" || kind === "open_diamond" || kind === "circle" ? size : 0);

/** An arrow head at `tip`, pointing along `dir`: its path, and whether it's filled with the stroke color. */
export function arrowPath(kind: ArrowKind, tip: Point, dir: Point, size: number): { d: string; fill: "stroke" | "background" | "none" } | null {
  const back = mul(dir, -1);
  const n = perp(dir);
  const at = (along: number, across: number) => add(add(tip, mul(back, along)), mul(n, across));
  switch (kind) {
    case "arrow":
      return { d: `M ${pt(tip)} L ${pt(at(size, size * 0.45))} L ${pt(at(size, -size * 0.45))} Z`, fill: "stroke" };
    case "open":
      return { d: `M ${pt(at(size, size * 0.45))} L ${pt(tip)} L ${pt(at(size, -size * 0.45))}`, fill: "none" };
    case "diamond":
    case "open_diamond":
      return {
        d: `M ${pt(tip)} L ${pt(at(size / 2, size * 0.35))} L ${pt(at(size, 0))} L ${pt(at(size / 2, -size * 0.35))} Z`,
        fill: kind === "diamond" ? "stroke" : "background",
      };
    case "circle": {
      const c = at(size / 2, 0);
      const r = size / 2;
      return { d: `M ${f(c.x - r)} ${f(c.y)} A ${f(r)} ${f(r)} 0 1 0 ${f(c.x + r)} ${f(c.y)} A ${f(r)} ${f(r)} 0 1 0 ${f(c.x - r)} ${f(c.y)} Z`, fill: "stroke" };
    }
    case "bar":
      return { d: `M ${pt(at(1, size * 0.5))} L ${pt(at(1, -size * 0.5))}`, fill: "none" };
    default:
      return null;
  }
}
