/**
 * Hierarchy layout: places a tree (or forest) of boxes level by level.
 *
 * Each subtree is laid out on its own into a bounding box, and a parent's
 * children are arranged in a row, a column (shifted by `indent`, joined by a
 * spine), a grid, or hanging from a line down from the parent (`both`, `left`,
 * `right`). Works in logical axes (see `axis`), so all four
 * directions share the code. Subtrees don't interleave (no contour
 * compaction): simpler and very stable when nodes are added.
 */
import type { Arrangement, Direction, Id, Point } from "../types";
import { axis, type Item, type Placed } from "./item";
import { levelOptions, type Layout } from "./options";

export interface TreeInfo {
  arrangement: Arrangement;
  direction: Direction;
  indent: number;
}

export interface HierarchyResult extends Placed {
  /** How each parent's children are arranged, for routing tree edges. */
  info: Map<Id, TreeInfo>;
}

interface Sub {
  W: number;
  H: number;
  /** Box top-left of every node in the subtree, relative to the subtree's top-left. */
  nodes: { id: Id; c: number; m: number }[];
  /** Cross offset of the root's box. */
  rootC: number;
}

export function layoutHierarchy(items: Map<Id, Item>, roots: Id[], layout: Layout): HierarchyResult {
  const ax = axis(layout.direction);
  const info = new Map<Id, TreeInfo>();
  const logical = (id: Id) => {
    const it = items.get(id)!;
    const { W, H } = ax.size(it.width, it.height);
    // The frame center's cross offset inside the box.
    const ac = layout.direction === "down" || layout.direction === "up" ? it.ax : it.ay;
    return { it, W, H, ac };
  };

  const sub = (id: Id, depth: number): Sub => {
    const { it, W, H, ac } = logical(id);
    const kids = it.children.filter((k) => items.has(k));
    if (!kids.length) return { W, H, nodes: [{ id, c: 0, m: 0 }], rootC: 0 };
    const o = levelOptions(layout, depth);
    const allLeaves = kids.every((k) => !items.get(k)!.children.some((g) => items.has(g)));
    const arrangement = it.arrange ?? (allLeaves ? o.leaves : o.children);
    info.set(id, { arrangement, direction: layout.direction, indent: o.indent });
    const subs = kids.map((k) => sub(k, depth + 1));
    const nodes: Sub["nodes"] = [];
    const add = (s: Sub, c: number, m: number) => {
      for (const n of s.nodes) nodes.push({ id: n.id, c: n.c + c, m: n.m + m });
    };

    if (arrangement === "column") {
      let m = H + o.levelGap / 2;
      let width = W;
      for (const s of subs) {
        add(s, o.indent, m);
        m += s.H + o.siblingGap;
        width = Math.max(width, o.indent + s.W);
      }
      nodes.unshift({ id, c: 0, m: 0 });
      return { W: width, H: m - o.siblingGap, nodes, rootC: 0 };
    }

    if (arrangement === "both" || arrangement === "left" || arrangement === "right") {
      // Hanging: a line down from the parent's frame center (the spine), the children's
      // subtrees beside it, `indent` away: all on one side, or alternating left and right
      // in rows of two for `both`.
      const left = (i: number) => (arrangement === "both" ? i % 2 === 0 : arrangement === "left");
      let leftW = 0;
      let rightW = 0;
      subs.forEach((s, i) => {
        if (left(i)) leftW = Math.max(leftW, s.W);
        else rightW = Math.max(rightW, s.W);
      });
      const spine = Math.max(ac, leftW ? leftW + o.indent : 0);
      const rootC = spine - ac;
      const perRow = arrangement === "both" ? 2 : 1;
      let m = H + o.levelGap / 2;
      for (let i = 0; i < subs.length; i += perRow) {
        const row = subs.slice(i, i + perRow);
        row.forEach((s, k) => add(s, left(i + k) ? spine - o.indent - s.W : spine + o.indent, m));
        m += Math.max(...row.map((s) => s.H)) + o.siblingGap;
      }
      nodes.unshift({ id, c: rootC, m: 0 });
      return { W: Math.max(rootC + W, rightW ? spine + o.indent + rightW : 0), H: m - o.siblingGap, nodes, rootC };
    }

    if (arrangement === "grid") {
      const cols = Math.max(1, Math.min(o.columns, subs.length));
      const colW = Array<number>(cols).fill(0);
      const rowH: number[] = [];
      subs.forEach((s, i) => {
        colW[i % cols] = Math.max(colW[i % cols], s.W);
        const r = Math.floor(i / cols);
        rowH[r] = Math.max(rowH[r] ?? 0, s.H);
      });
      const gridW = colW.reduce((a, b) => a + b, 0) + o.siblingGap * (cols - 1);
      const gridC = Math.max(0, (W - gridW) / 2);
      const rootC = Math.max(0, (gridW - W) / 2);
      const top = H + o.levelGap;
      subs.forEach((s, i) => {
        const col = i % cols;
        const r = Math.floor(i / cols);
        let c = gridC;
        for (let k = 0; k < col; k++) c += colW[k] + o.siblingGap;
        let m = top;
        for (let k = 0; k < r; k++) m += rowH[k] + o.siblingGap;
        add(s, c + (colW[col] - s.W) / 2, m);
      });
      nodes.unshift({ id, c: rootC, m: 0 });
      const gridH = rowH.reduce((a, b) => a + b, 0) + o.siblingGap * (rowH.length - 1);
      return { W: Math.max(W, gridW), H: top + gridH, nodes, rootC };
    }

    // Row: subtrees side by side, the parent over them.
    const xs: number[] = [];
    let c = 0;
    subs.forEach((s, i) => {
      if (i > 0) c += s.nodes.length > 1 || subs[i - 1].nodes.length > 1 ? o.subtreeGap : o.siblingGap;
      xs.push(c);
      c += s.W;
    });
    const centerOf = (i: number) => xs[i] + subs[i].rootC + logical(kids[i]).ac;
    let rootC = o.align === "start" ? xs[0] + subs[0].rootC : (centerOf(0) + centerOf(subs.length - 1)) / 2 - ac;
    const shift = rootC < 0 ? -rootC : 0;
    rootC += shift;
    const top = H + o.levelGap;
    let height = 0;
    subs.forEach((s, i) => {
      add(s, xs[i] + shift, top);
      height = Math.max(height, s.H);
    });
    nodes.unshift({ id, c: rootC, m: 0 });
    return { W: Math.max(rootC + W, c + shift), H: top + height, nodes, rootC };
  };

  // The forest: top-level subtrees in a row.
  const centers = new Map<Id, Point>();
  let c = 0;
  roots.forEach((root, i) => {
    if (!items.has(root)) return;
    const s = sub(root, 0);
    if (i > 0) c += layout.subtreeGap;
    for (const n of s.nodes) {
      const { it, W, H } = logical(n.id);
      const r = ax.rect(c + n.c, n.m, W, H);
      centers.set(n.id, { x: r.x + it.ax, y: r.y + it.ay });
    }
    c += s.W;
  });
  return { centers, info };
}
