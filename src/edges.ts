/**
 * Edge routing: paths between placed frames, arrows at their ends, and the
 * label point. Pure geometry, so it is tested without a DOM.
 */
import { axis } from "./layout/item";
import type { ActivityLink } from "./layout/activity";
import type { TreeInfo } from "./layout/hierarchy";
import type { ResolvedShape } from "./shapes";
import type { Anchor, ArrowKind, Direction, Id, Point, Routing } from "./types";

/** A placed node frame: its center and size. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: ResolvedShape;
}

/**
 * A path: a polyline, or a chain of cubic Béziers (`3n + 1` points: start, then two control
 * points and an end point for each of the `n` pieces; most curves have one piece).
 */
export type Route = { kind: "poly"; points: Point[] } | { kind: "cubic"; points: Point[] };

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

/** The point on the frame's outline for an anchor. */
export function anchorPoint(f: Frame, a: Anchor): Point {
  return boundaryPoint(f, { x: f.x + (a.x * f.width) / 2, y: f.y + (a.y * f.height) / 2 });
}

/**
 * The anchor for a point (graph coordinates) seen from the frame's center: scaled onto the
 * frame's box, so the larger of |x| and |y| is 1. Near the middle of a side it snaps to it, so
 * elbow edges come out straight. Null at the center.
 */
export function anchorToward(f: Frame, p: Point): Anchor | null {
  let x = (p.x - f.x) / (f.width / 2);
  let y = (p.y - f.y) / (f.height / 2);
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (m < 1e-9) return null;
  x /= m;
  y /= m;
  if (Math.abs(x) < 0.08) x = 0;
  if (Math.abs(y) < 0.08) y = 0;
  const r = (v: number) => Math.round(v * 1000) / 1000 || 0;
  return { x: r(x), y: r(y) };
}

/** Whether an anchor (or a point's direction) is on a left or right side rather than the top or bottom. */
const horizontal = (a: Anchor) => Math.abs(a.x) >= Math.abs(a.y);
/** The middle of the side that faces a point. */
const facing = (f: Frame, p: Point): Anchor => {
  const dx = (p.x - f.x) / (f.width / 2);
  const dy = (p.y - f.y) / (f.height / 2);
  return Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
};

/**
 * An edge with one or both ends anchored on the outlines. A free end faces the other end:
 * the middle of the facing side for elbow (orthogonal) edges, the outline towards the other end
 * otherwise. Elbow edges leave and enter at right angles to the sides; curved edges too.
 */
export function anchoredRoute(a: Frame, b: Frame, routing: Routing, source?: Anchor, target?: Anchor): Route {
  const toAnchor = (f: Frame, p: Point): Anchor => ({ x: (p.x - f.x) / (f.width / 2), y: (p.y - f.y) / (f.height / 2) });
  let sa = source;
  let ta = target;
  let start = sa ? anchorPoint(a, sa) : null;
  let end = ta ? anchorPoint(b, ta) : null;
  if (!start) {
    const other = end ?? b;
    sa = routing === "orthogonal" ? facing(a, other) : toAnchor(a, boundaryPoint(a, other));
    start = anchorPoint(a, sa);
  }
  if (!end) {
    ta = routing === "orthogonal" ? facing(b, start) : toAnchor(b, boundaryPoint(b, start));
    end = anchorPoint(b, ta);
  }
  const ha = horizontal(sa!);
  const hb = horizontal(ta!);
  if (routing === "straight") return { kind: "poly", points: [start, end] };
  if (routing === "curved") {
    // Leave and arrive square to the sides, pulled out by a third of the distance.
    const k = Math.max(24, len(sub(end, start)) / 3);
    const out = (an: Anchor, h: boolean): Point => (h ? { x: Math.sign(an.x) || 1, y: 0 } : { x: 0, y: Math.sign(an.y) || 1 });
    return { kind: "cubic", points: [start, add(start, mul(out(sa!, ha), k)), add(end, mul(out(ta!, hb), k)), end] };
  }
  return { kind: "poly", points: elbow(start, ha ? { x: Math.sign(sa!.x) || 1, y: 0 } : { x: 0, y: Math.sign(sa!.y) || 1 }, end, hb ? { x: Math.sign(ta!.x) || 1, y: 0 } : { x: 0, y: Math.sign(ta!.y) || 1 }) };
}

/** How far an elbow edge runs straight out of a side before it may turn. */
const STUB = 20;

/**
 * An orthogonal path from `a`, leaving in direction `da` (a unit axis vector, out of its node),
 * to `b`, arriving from direction `db` (out of its node): at most five segments, always leaving
 * and arriving square to the sides and at least `STUB` out before turning back.
 */
export function elbow(a: Point, da: Point, b: Point, db: Point): Point[] {
  const ha = da.x !== 0;
  const hb = db.x !== 0;
  // Ahead of a point along its direction, by at least STUB.
  const ahead = (from: Point, d: Point, to: Point) => (to.x - from.x) * d.x + (to.y - from.y) * d.y >= STUB;
  let points: Point[];
  if (ha === hb) {
    // Parallel sides: one cross segment between them, or around when they face the same way.
    const axis = ha ? "x" : "y";
    const other = ha ? "y" : "x";
    const sa = ha ? da.x : da.y;
    const sb = ha ? db.x : db.y;
    const at = (m: number, n: number): Point => (ha ? { x: m, y: n } : { x: n, y: m });
    if (sa === sb) {
      const m = sa > 0 ? Math.max(a[axis], b[axis]) + STUB : Math.min(a[axis], b[axis]) - STUB;
      points = [a, at(m, a[other]), at(m, b[other]), b];
    } else {
      const m = (a[axis] + b[axis]) / 2;
      if ((m - a[axis]) * sa >= STUB && (m - b[axis]) * sb >= STUB) points = [a, at(m, a[other]), at(m, b[other]), b];
      else {
        const ma = a[axis] + sa * STUB;
        const mb = b[axis] + sb * STUB;
        const n = (a[other] + b[other]) / 2;
        points = [a, at(ma, a[other]), at(ma, n), at(mb, n), at(mb, b[other]), b];
      }
    }
  } else {
    // Perpendicular sides: one corner when it's ahead of both ends, else step out and go around.
    const corner = ha ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    if (ahead(a, da, corner) && ahead(b, db, corner)) points = [a, corner, b];
    else {
      const a1 = { x: a.x + da.x * STUB, y: a.y + da.y * STUB };
      const b1 = { x: b.x + db.x * STUB, y: b.y + db.y * STUB };
      points = [a, a1, ha ? { x: a1.x, y: b1.y } : { x: b1.x, y: a1.y }, b1, b];
    }
  }
  return tidy(points);
}

/** The point bends are stored relative to: the middle between the two frames' centers. */
export const bendOrigin = (a: Frame, b: Frame): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Whether `p` lies across a frame's width (`vertical`: above or below it) or height (beside it). */
const within = (f: Frame, p: Point, vertical: boolean) => (vertical ? Math.abs(p.x - f.x) <= f.width / 2 : Math.abs(p.y - f.y) <= f.height / 2);

/**
 * Where a line across the frame at `c` (an x for a top or bottom side, a y for a left or right
 * side) leaves its outline, on the side `sign` (+1: bottom or right). `c` is kept a little
 * inside the frame, so the line meets the outline.
 */
export function sidePoint(f: Frame, vertical: boolean, sign: number, c: number): Point {
  const half = vertical ? f.width / 2 : f.height / 2;
  const center = vertical ? f.x : f.y;
  const margin = Math.min(10, half / 2);
  const u = Math.max(-half + margin, Math.min(half - margin, c - center));
  const s = sign >= 0 ? 1 : -1;
  if (f.shape.name === "rect") return vertical ? { x: f.x + u, y: f.y + (s * f.height) / 2 } : { x: f.x + (s * f.width) / 2, y: f.y + u };
  // Other shapes: the ray from the center whose outline point is at `u` across, by bisection
  // over its angle from straight out of the side (-90° to 90°); exact for convex outlines.
  let lo = -Math.PI / 2;
  let hi = Math.PI / 2;
  let p = { x: 0, y: 0 };
  for (let i = 0; i < 30; i++) {
    const phi = (lo + hi) / 2;
    p = vertical
      ? f.shape.boundary(f.width, f.height, Math.sin(phi) * f.width, s * Math.cos(phi) * f.height)
      : f.shape.boundary(f.width, f.height, s * Math.cos(phi) * f.width, Math.sin(phi) * f.height);
    if ((vertical ? p.x : p.y) < u) lo = phi;
    else hi = phi;
  }
  return vertical ? { x: f.x + u, y: f.y + p.y } : { x: f.x + p.x, y: f.y + u };
}

/** Orthogonal points from `start`, leaving along `dir`, to `to`: a corner, or a step out first when `to` is behind. */
function connect(start: Point, dir: Point, to: Point): Point[] {
  const h = dir.x !== 0;
  const ahead = h ? (to.x - start.x) * dir.x : (to.y - start.y) * dir.y;
  const aligned = h ? Math.abs(to.y - start.y) < 1e-6 : Math.abs(to.x - start.x) < 1e-6;
  if (ahead >= STUB || (aligned && ahead > 0)) return [start, h ? { x: to.x, y: start.y } : { x: start.x, y: to.y }, to];
  const s1 = { x: start.x + dir.x * STUB, y: start.y + dir.y * STUB };
  return [start, s1, h ? { x: s1.x, y: to.y } : { x: to.x, y: s1.y }, to];
}

/**
 * Where an edge end leaves its frame towards the first bend `p` (the next bend `q` says which
 * way the path turns there): the start point and its direction out of the frame. Anchored ends
 * leave from the anchor, square to its side. Otherwise the end segment is square to the next one
 * (perpendicular to `p → q`), or, with a single bend, runs across the frame's width when `p` is
 * above or below it, else across its height; it leaves from the side facing `p`, lined up with it.
 */
function bentEnd(f: Frame, p: Point, q: Point | undefined, anchor?: Anchor): { start: Point; dir: Point } {
  if (anchor) {
    const h = horizontal(anchor);
    return { start: anchorPoint(f, anchor), dir: h ? { x: Math.sign(anchor.x) || 1, y: 0 } : { x: 0, y: Math.sign(anchor.y) || 1 } };
  }
  let vertical: boolean;
  if (q && (Math.abs(q.x - p.x) > 1e-6 || Math.abs(q.y - p.y) > 1e-6)) vertical = Math.abs(q.x - p.x) > Math.abs(q.y - p.y);
  else vertical = within(f, p, true) || !within(f, p, false);
  const sign = vertical ? Math.sign(p.y - f.y) || 1 : Math.sign(p.x - f.x) || 1;
  const start = sidePoint(f, vertical, sign, vertical ? p.x : p.y);
  return { start, dir: vertical ? { x: 0, y: sign } : { x: sign, y: 0 } };
}

/**
 * An orthogonal edge through stored bends (`bends`, already in graph coordinates): the corners
 * of the path, joined by straight lines, with corners added where two bends aren't in line.
 * The ends leave and reach the frames square to a side (see `bentEnd`).
 */
export function bentRoute(a: Frame, b: Frame, bends: Point[], source?: Anchor, target?: Anchor): Route {
  if (bends.length === 0) return anchoredRoute(a, b, "orthogonal", source, target);
  const inner: Point[] = [bends[0]];
  for (let i = 1; i < bends.length; i++) {
    const prev = inner[inner.length - 1];
    const p = bends[i];
    if (Math.abs(prev.x - p.x) > 1e-6 && Math.abs(prev.y - p.y) > 1e-6) inner.push({ x: p.x, y: prev.y });
    inner.push(p);
  }
  const first = inner[0];
  const last = inner[inner.length - 1];
  const s = bentEnd(a, first, inner[1], source);
  const e = bentEnd(b, last, inner[inner.length - 2], target);
  const head = connect(s.start, s.dir, first);
  const tail = connect(e.start, e.dir, last).reverse();
  return { kind: "poly", points: tidy([...head, ...inner.slice(1, -1), ...tail]) };
}

/**
 * A straight or curved edge through stored bends (`bends`, in graph coordinates): a polyline,
 * or a smooth curve through them (Catmull–Rom, as cubic pieces). Each end faces its nearest
 * bend, or sits at its anchor; a curve leaves an anchor square to its side.
 */
export function throughRoute(a: Frame, b: Frame, routing: Routing, bends: Point[], source?: Anchor, target?: Anchor): Route {
  const start = source ? anchorPoint(a, source) : boundaryPoint(a, bends[0]);
  const end = target ? anchorPoint(b, target) : boundaryPoint(b, bends[bends.length - 1]);
  const p = [start, ...bends, end];
  if (routing !== "curved") return { kind: "poly", points: p };
  // Tangent at each point: along its neighbours; at an end, towards the next point, or square out of an anchored side.
  const out = (an: Anchor): Point => (horizontal(an) ? { x: Math.sign(an.x) || 1, y: 0 } : { x: 0, y: Math.sign(an.y) || 1 });
  const tangent = (i: number): Point => {
    if (i === 0) return source ? mul(out(source), len(sub(p[1], p[0]))) : sub(p[1], p[0]);
    if (i === p.length - 1) return target ? mul(out(target), -len(sub(p[i], p[i - 1]))) : sub(p[i], p[i - 1]);
    return mul(sub(p[i + 1], p[i - 1]), 0.5);
  };
  const points: Point[] = [start];
  for (let i = 0; i + 1 < p.length; i++) points.push(add(p[i], mul(tangent(i), 1 / 3)), sub(p[i + 1], mul(tangent(i + 1), 1 / 3)), p[i + 1]);
  return { kind: "cubic", points };
}

/** Whether a route is made of horizontal and vertical segments only (so its segments can be moved). */
export function isOrthogonal(r: Route): boolean {
  if (r.kind !== "poly" || r.points.length < 2) return false;
  return r.points.every((p, i) => i === 0 || Math.abs(p.x - r.points[i - 1].x) < 0.5 || Math.abs(p.y - r.points[i - 1].y) < 0.5);
}

/**
 * The bends of an orthogonal route after moving its segment `index` (from `points[index]` to
 * `points[index + 1]`) across by `by` (graph px; a vertical segment moves right, a horizontal one
 * down): its inner corners, with that segment's corners moved. A route of one segment gets one
 * bend at its moved middle. The ends aren't bends: they follow the end segments (see `bentRoute`).
 */
export function moveSegment(points: Point[], index: number, by: number): Point[] {
  const p = points[index];
  const q = points[index + 1];
  const vertical = Math.abs(p.x - q.x) < Math.abs(p.y - q.y);
  const shift = (pt: Point): Point => (vertical ? { x: pt.x + by, y: pt.y } : { x: pt.x, y: pt.y + by });
  if (points.length === 2) return [shift({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })];
  return points.slice(1, -1).map((pt, i) => (i + 1 === index || i + 1 === index + 1 ? shift(pt) : pt));
}

/** Distance from `p` to the segment `a`–`b`. */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2));
  return len(sub(p, add(a, mul(d, t))));
}

/**
 * Bends of a straight or curved edge without those that lie in line: a bend within `tol` of the
 * segment between its neighbours (the ends for the first and last: `start` and `end`, the points
 * the edge comes from) is dropped, and the check repeats, so moving one point in line with its
 * neighbours, or a neighbour in line with them, joins the two pieces into one.
 */
export function reduceBends(start: Point, end: Point, bends: Point[], tol: number): Point[] {
  const list = [...bends];
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < list.length; i++) {
      const prev = i === 0 ? start : list[i - 1];
      const next = i === list.length - 1 ? end : list[i + 1];
      if (distanceToSegment(list[i], prev, next) < tol) {
        list.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return list;
}

/**
 * An orthogonal path without short steps: an inner segment shorter than `tol` (not one at either
 * end) is removed with its two corners, and the parallel segments before and after it become one
 * line, at the place of the one that wasn't moved (`moved`: the index of the segment the user
 * moves, or null: the place of the segment before). Then corners in line are dropped. The ends
 * stay as they are; `bentRoute` lines them up again with the corners that remain.
 */
export function reduceCorners(points: Point[], moved: number | null, tol: number): Point[] {
  let p = tidy(points);
  let m = moved;
  for (let k = 1; k + 2 < p.length; k++) {
    if (len(sub(p[k + 1], p[k])) >= tol) continue;
    // Segments k - 1 (p[k-1] → p[k]) and k + 1 (p[k+1] → p[k+2]) are parallel; join them.
    const horizontalJoin = Math.abs(p[k].x - p[k + 1].x) < Math.abs(p[k].y - p[k + 1].y);
    const keep = m === k - 1 ? p[k + 1] : p[k];
    const at = (q: Point): Point => (horizontalJoin ? { x: q.x, y: keep.y } : { x: keep.x, y: q.y });
    p[k - 1] = at(p[k - 1]);
    p[k + 2] = at(p[k + 2]);
    p.splice(k, 2);
    if (m !== null) m = m > k + 1 ? m - 2 : m >= k - 1 ? k - 1 : m;
    // Joining can leave points on top of each other or in line: drop them, then look again from the start.
    p = tidy(p);
    k = 0;
  }
  return tidy(p);
}

/** How wide a section `pullSegment` pulls out of a segment of length `length`: a third of it, 16 to 120 px. */
export const detourWidth = (length: number) => Math.max(16, Math.min(120, length / 3));

/**
 * The bends of an orthogonal route after pulling a section out of its segment `index` (from
 * `points[index]` to `points[index + 1]`) by `by` (graph px; out of a vertical segment to the
 * right, out of a horizontal one down): a three-sided detour, `width` wide (default `detourWidth`)
 * and centered on the segment's middle, replaces that part of the segment. Its inner corners,
 * with the detour's four inserted.
 */
export function pullSegment(points: Point[], index: number, by: number, width?: number): Point[] {
  const p = points[index];
  const q = points[index + 1];
  const d = sub(q, p);
  const u = unit(d);
  const w = width ?? detourWidth(len(d));
  const vertical = Math.abs(d.x) < Math.abs(d.y);
  const out: Point = vertical ? { x: by, y: 0 } : { x: 0, y: by };
  const m = mul(add(p, q), 0.5);
  const a = add(m, mul(u, -w / 2));
  const b = add(m, mul(u, w / 2));
  const inner = points.slice(1, -1);
  inner.splice(index, 0, a, add(a, out), add(b, out), b);
  return inner;
}

/** A tree edge from a parent to a child in a hierarchy: a bus for rows and grids, a spine for columns and hanging children. */
export function treeRoute(parent: Frame, child: Frame, info: TreeInfo, assistant = false): Route {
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
  if (assistant || info.arrangement === "both" || info.arrangement === "left" || info.arrangement === "right") {
    // Down the spine from the parent's center, then across to the child's near side.
    const sc = p.c + p.W / 2;
    const end = { c: c.c + c.W / 2 < sc ? c.c + c.W : c.c, m: c.m + c.H / 2 };
    return { kind: "poly", points: [pt(sc, p.m + p.H), pt(sc, end.m), pt(end.c, end.m)] };
  }
  const start = { c: p.c + p.W / 2, m: p.m + p.H };
  const end = { c: c.c + c.W / 2, m: c.m };
  let mid = (start.m + end.m) / 2;
  if (info.bus !== undefined) {
    // The bus the layout gave the row, shared by all children: a child moved further away gets a
    // longer drop; one moved closer pulls its own bus along, but never closer to the parent than
    // a quarter of the level gap past its box (so not through its labels).
    const near = (info.levelGap ?? 48) / 4;
    const center = p.m + p.H / 2;
    mid = Math.max(center + (info.busMin ?? p.H / 2 + near), Math.min(center + info.bus, end.m - near));
  }
  return { kind: "poly", points: [pt(start.c, start.m), pt(start.c, mid), pt(end.c, mid), pt(end.c, end.m)] };
}

/**
 * An orthogonal edge in an activity network (described for direction `right`): out of the
 * source's right side, along its row, down or up in the gap before the target's column
 * (`gap / 2` before the target), into the target's left side. Edges into one target share
 * that last stretch. With the layout's `link`, it turns in the middle of the gaps; with a
 * corridor (a link that spans columns), it drops into the corridor in the gap after the source
 * and runs along it to the gap before the target. Null when the target isn't ahead of the source
 * (moved back by the user, or a link that closes a cycle): those are routed as other edges.
 * `spreadLanes` then moves apart turns that would overlap.
 *
 * `ports`: where it leaves and arrives, across, relative to the middle of the side (`activityPorts`).
 */
export function activityRoute(a: Frame, b: Frame, direction: Direction, gap: number, link?: ActivityLink, ports?: Ports): Route | null {
  const ax = axis(direction);
  const A = ax.toL(a);
  const B = ax.toL(b);
  const sa = ax.size(a.width, a.height);
  const sb = ax.size(b.width, b.height);
  const out = ports?.out ?? 0;
  const into = ports?.into ?? 0;
  const start = { c: A.c + out, m: A.m + sa.H / 2 };
  const end = { c: B.c + into, m: B.m - sb.H / 2 };
  const room = end.m - start.m;
  if (room < 8) return null;
  const pt = (c: number, m: number) => ax.fromL(c, m);
  const step = Math.min(gap / 2, room / 2);
  let turn = Math.max(end.m - step, start.m + step);
  let drop = Math.min(start.m + step, turn);
  // The layout's gaps, when the nodes are still where it put them (no offsets in the way).
  if (link && start.m < A.m + link.drop && A.m + link.drop <= B.m + link.turn && B.m + link.turn < end.m) {
    drop = A.m + link.drop;
    turn = B.m + link.turn;
  }
  const corridor = link?.corridor;
  if (corridor !== undefined) {
    const lane = A.c + corridor + out;
    return { kind: "poly", points: tidy([start, { c: start.c, m: drop }, { c: lane, m: drop }, { c: lane, m: turn }, { c: end.c, m: turn }, end].map((p) => pt(p.c, p.m))) };
  }
  if (Math.abs(start.c - end.c) < 0.5) return { kind: "poly", points: [pt(start.c, start.m), pt(start.c, end.m)] };
  return { kind: "poly", points: [pt(start.c, start.m), pt(start.c, turn), pt(end.c, turn), pt(end.c, end.m)] };
}

/** Where an activity network edge leaves its source and arrives at its target: across, relative to the middle of the side. */
export interface Ports {
  out: number;
  into: number;
}

/** An activity network edge, for `activityPorts`. */
export interface PortEdge {
  from: Id;
  to: Id;
  layer: string;
  a: Frame;
  b: Frame;
  direction: Direction;
}

/**
 * The ports of activity network edges (described for direction `right`): at each side of a node
 * (out of the source, into the target), each layer's edges get their own point; edges on one
 * layer share theirs (they fan out or merge there), except several between the same two nodes.
 * The points are ordered top to bottom by where their edges go (the mean of the other ends,
 * relative to the node), ties by layer in the order first seen, so that they don't cross; the
 * point whose edges go straightest stays at the middle of the side, the others 14 px apart
 * (closer on a small node). Returns the ports in the same order as the edges.
 */
export function activityPorts(edges: PortEdge[]): Ports[] {
  const layerOrder = new Map<string, number>();
  for (const e of edges) if (!layerOrder.has(e.layer)) layerOrder.set(e.layer, layerOrder.size);
  // Edges on one layer between the same two nodes: their index, so each gets its own point.
  const seen = new Map<string, number>();
  const nth = edges.map((e) => {
    const key = JSON.stringify([e.from, e.to, e.layer]);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n;
  });
  type Port = { layer: string; nth: number; members: number[]; deltas: number[] };
  const sides = new Map<string, { size: number; ports: Map<string, Port> }>();
  const add = (side: string, size: number, port: string, layer: string, n: number, edge: number, delta: number) => {
    let s = sides.get(side);
    if (!s) sides.set(side, (s = { size, ports: new Map() }));
    let p = s.ports.get(port);
    if (!p) s.ports.set(port, (p = { layer, nth: n, members: [], deltas: [] }));
    p.members.push(edge);
    p.deltas.push(delta);
  };
  edges.forEach((e, i) => {
    const ax = axis(e.direction);
    const A = ax.toL(e.a);
    const B = ax.toL(e.b);
    add(JSON.stringify(["out", e.from]), ax.size(e.a.width, e.a.height).W, JSON.stringify([e.layer, nth[i]]), e.layer, nth[i], i, B.c - A.c);
    add(JSON.stringify(["in", e.to]), ax.size(e.b.width, e.b.height).W, JSON.stringify([e.layer, nth[i]]), e.layer, nth[i], i, A.c - B.c);
  });
  const result: Ports[] = edges.map(() => ({ out: 0, into: 0 }));
  for (const [side, { size, ports }] of sides) {
    const list = [...ports.values()].map((p) => ({ ...p, mean: p.deltas.reduce((x, y) => x + y, 0) / p.deltas.length }));
    list.sort((x, y) => x.mean - y.mean || layerOrder.get(x.layer)! - layerOrder.get(y.layer)! || x.nth - y.nth);
    let z = 0;
    list.forEach((p, i) => {
      // The straightest; of equally straight ones going up, the last (so the others are above it).
      const d = Math.abs(p.mean) - Math.abs(list[z].mean);
      if (d < -0.5 || (d <= 0.5 && p.mean < -0.5)) z = i;
    });
    const reach = Math.max(1, z, list.length - 1 - z);
    const spacing = Math.min(14, Math.max(0, size / 2 - 4) / reach);
    const outSide = side.startsWith('["out"');
    list.forEach((p, i) => {
      for (const edge of p.members) result[edge][outSide ? "out" : "into"] = (i - z) * spacing;
    });
  }
  return result;
}

/** An activity network edge's route, for `spreadLanes`. */
export interface LaneEdge {
  route: Route;
  from: Id;
  to: Id;
  layer: string;
  direction: Direction;
  gap: number;
  /** Edges are spread only against others with the same group (their block). */
  group: number;
}

/**
 * Moves apart the turns of activity network edges that run in the same gap and would overlap:
 * each turn (a stretch across the rows) gets a lane, lanes spread around the middle of the gap
 * (at most 10 px apart). Turns share a lane only when they overlap where edges meet anyway: the
 * first turns of edges from one node, or the last turns of edges into one node, on one layer.
 * Lanes are ordered so that overlapping turns don't cross (described for direction `right`):
 * of two turns going down, the one ending lower is nearer the source (left), and of two ending on
 * the same row the one starting higher is nearer the target; turns going up the other way round,
 * and turns going down left of those going up. Returns the routes, changed where needed, in the
 * same order.
 */
export function spreadLanes(edges: LaneEdge[]): Route[] {
  type Seg = { edge: number; i: number; s: number; e: number; lo: number; hi: number; first: boolean; last: boolean; from: Id; to: Id; layer: string };
  const logical = edges.map((e) => (e.route.kind === "poly" ? e.route.points.map((p) => axis(e.direction).toL(p)) : null));
  const gaps = new Map<string, Seg[]>();
  edges.forEach((e, edge) => {
    const L = logical[edge];
    if (!L || L.length < 4) return;
    for (let i = 1; i + 2 < L.length; i++) {
      if (Math.abs(L[i].m - L[i + 1].m) > 1e-6 || Math.abs(L[i].c - L[i + 1].c) < 0.5) continue;
      const key = `${e.group}|${e.direction}|${Math.round(L[i].m)}`;
      let list = gaps.get(key);
      if (!list) gaps.set(key, (list = []));
      list.push({ edge, i, s: L[i].c, e: L[i + 1].c, lo: Math.min(L[i].c, L[i + 1].c), hi: Math.max(L[i].c, L[i + 1].c), first: i === 1, last: i + 2 === L.length - 1, from: e.from, to: e.to, layer: e.layer });
    }
  });
  const shares = (x: Seg, y: Seg) =>
    x.layer === y.layer && ((x.first && y.first && x.from === y.from) || (x.last && y.last && x.to === y.to));
  const overlaps = (x: Seg, y: Seg) => x.lo < y.hi + 2 && y.lo < x.hi + 2;
  for (const segs of gaps.values()) {
    if (segs.length < 2) continue;
    // Left to right: turns going down (lower ends first, then higher starts), then turns going up (higher ends first, then lower starts).
    const order = (x: Seg): [number, number, number] => (x.e > x.s ? [0, -x.e, -x.s] : [1, x.e, x.s]);
    const sorted = [...segs].sort((x, y) => {
      const a = order(x);
      const b = order(y);
      return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    });
    // Each turn right of every lane with a turn it overlaps (and doesn't share with), so the order holds;
    // in the lane of a turn it shares with when there is one further right.
    const laneOf = new Map<Seg, number>();
    let lanes = 0;
    for (const s of sorted) {
      let after = -1;
      let join = Infinity;
      for (const [o, lane] of laneOf) {
        if (!overlaps(s, o)) continue;
        if (shares(s, o)) join = Math.min(join, lane);
        else after = Math.max(after, lane);
      }
      let lane = after + 1;
      if (join !== Infinity && join > after) {
        // Joining is fine only if nothing in that lane conflicts with s.
        const ok = [...laneOf].every(([o, l]) => l !== join || !overlaps(s, o) || shares(s, o));
        if (ok) lane = join;
      }
      laneOf.set(s, lane);
      lanes = Math.max(lanes, lane + 1);
    }
    if (lanes < 2) continue;
    const gap = edges[segs[0].edge].gap;
    const spacing = Math.min(10, gap / (lanes + 1));
    for (const s of segs) {
      const shift = (laneOf.get(s)! - (lanes - 1) / 2) * spacing;
      const L = logical[s.edge]!;
      L[s.i] = { c: L[s.i].c, m: L[s.i].m + shift };
      L[s.i + 1] = { c: L[s.i + 1].c, m: L[s.i + 1].m + shift };
    }
  }
  return edges.map((e, edge) => {
    const L = logical[edge];
    if (!L) return e.route;
    const ax = axis(e.direction);
    return { kind: "poly", points: L.map((p) => ax.fromL(p.c, p.m)) };
  });
}

/** Drops repeated and collinear points of an orthogonal path. */
function tidy(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((Math.abs(prev.x - last.x) < 1e-6 && Math.abs(last.x - p.x) < 1e-6) || (Math.abs(prev.y - last.y) < 1e-6 && Math.abs(last.y - p.y) < 1e-6))) out.pop();
    out.push(p);
  }
  return out;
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
  return { kind: r.kind, points: [...r.points].reverse() };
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
  const points = [...r.points];
  const n = points.length;
  points[n - 2] = add(points[n - 2], back);
  points[n - 1] = add(points[n - 1], back);
  return { kind: "cubic", points };
}

const f = (n: number) => String(Math.round(n * 10) / 10);
const pt = (p: Point) => `${f(p.x)} ${f(p.y)}`;

export function routePath(r: Route): string {
  if (r.kind === "poly") return `M ${r.points.map(pt).join(" L ")}`;
  return `M ${pt(r.points[0])} C ${r.points.slice(1).map(pt).join(" ")}`;
}

/** The pieces of a route: its segments, or its cubic pieces (each its 2 or 4 points). */
export function pieces(r: Route): Point[][] {
  const out: Point[][] = [];
  if (r.kind === "poly") for (let i = 0; i + 1 < r.points.length; i++) out.push([r.points[i], r.points[i + 1]]);
  else for (let i = 0; i + 3 < r.points.length; i += 3) out.push(r.points.slice(i, i + 4));
  return out;
}

/** The middle of a piece (`pieces`): of a segment, or of a cubic at t = 0.5. */
export function pieceMiddle(piece: Point[]): Point {
  if (piece.length === 2) return mul(add(piece[0], piece[1]), 0.5);
  const [p0, p1, p2, p3] = piece;
  return { x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 };
}

/** The point halfway along the route, for its label. */
export function midpoint(r: Route): Point {
  if (r.kind === "cubic") {
    // The middle piece's middle, or the point between the two middle pieces.
    const n = (r.points.length - 1) / 3;
    if (n % 2 === 0) return r.points[(3 * n) / 2];
    return pieceMiddle(pieces(r)[(n - 1) / 2]);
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
