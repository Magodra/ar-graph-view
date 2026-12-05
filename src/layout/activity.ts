/**
 * Activity network layout: items in a grid of columns and rows (described for
 * direction `right`). An item's column is its depth along the links (the
 * longest chain of predecessors before it); items without predecessors are in
 * the first column, one per row. Rows are given in a depth-first walk from the
 * sources: an item takes the first free row in its column at or below the
 * highest row of its predecessors, so a chain stays on one row and branches
 * open rows below it. A link that spans columns gets a corridor: a row free in
 * every column it passes, on its source's row when that is free, else on the
 * first row below that is free there and in the source's column (it drops into
 * that row right after the source). Corridors are reserved like items, so
 * later items go around them. Deterministic: sources and links in data order.
 */
import type { Id, Point } from "../types";
import { axis, type Item, type Link, type Placed } from "./item";
import type { Layout } from "./options";

export interface Grid {
  column: Map<Id, number>;
  row: Map<Id, number>;
  /** The corridor row of each link that spans columns, by `linkKey(from, to)`. */
  corridors: Map<string, number>;
}

/**
 * Where a link between two columns turns, for routing: `drop`, the middle of the gap after the
 * source's column (along, relative to the source's frame center); `turn`, the middle of the gap
 * before the target's column (relative to the target's center); and for a link that spans
 * columns its `corridor` (across, relative to the source's center).
 */
export interface ActivityLink {
  drop: number;
  turn: number;
  corridor?: number;
}

/** The key of a link in `Grid.corridors` and `GraphLayout.activityLinks`. */
export const linkKey = (from: Id, to: Id): string => JSON.stringify([from, to]);

/** The column and row of every item. Links that close a cycle are ignored. */
export function activityGrid(ids: Id[], links: Link[]): Grid {
  const known = new Set(ids);
  const succ = new Map<Id, Id[]>(ids.map((id) => [id, []]));
  for (const [from, to] of links) if (known.has(from) && known.has(to) && from !== to) succ.get(from)!.push(to);

  // Drop back edges (depth-first from each item in data order), so what's left is acyclic.
  const state = new Map<Id, 1 | 2>();
  const dag = new Map<Id, Id[]>(ids.map((id) => [id, []]));
  const pred = new Map<Id, Id[]>(ids.map((id) => [id, []]));
  const walk = (id: Id) => {
    state.set(id, 1);
    for (const s of succ.get(id)!) {
      if (state.get(s) === 1) continue;
      if (!dag.get(id)!.includes(s)) {
        dag.get(id)!.push(s);
        pred.get(s)!.push(id);
      }
      if (!state.has(s)) walk(s);
    }
    state.set(id, 2);
  };
  for (const id of ids) if (!state.has(id)) walk(id);

  // Columns: the longest chain of predecessors.
  const column = new Map<Id, number>();
  const columnOf = (id: Id): number => {
    let c = column.get(id);
    if (c === undefined) {
      c = 0;
      for (const p of pred.get(id)!) c = Math.max(c, columnOf(p) + 1);
      column.set(id, c);
    }
    return c;
  };
  for (const id of ids) columnOf(id);

  // Rows: depth first from the sources; an item is placed once all its predecessors are.
  const row = new Map<Id, number>();
  const used = new Map<number, Set<number>>();
  let rows = 0;
  const corridors = new Map<string, number>();
  const taken = (c: number) => {
    let set = used.get(c);
    if (!set) used.set(c, (set = new Set()));
    return set;
  };
  const reserve = (c: number, r: number) => {
    taken(c).add(r);
    rows = Math.max(rows, r + 1);
  };
  const place = (id: Id, preferred: number) => {
    const c = column.get(id)!;
    let r = preferred;
    while (taken(c).has(r)) r++;
    reserve(c, r);
    row.set(id, r);
  };
  // The corridor of a link from a placed item across the columns before `to`'s.
  const corridor = (from: Id, to: Id) => {
    const key = linkKey(from, to);
    const c0 = column.get(from)!;
    const c1 = column.get(to)!;
    if (c1 - c0 < 2 || corridors.has(key)) return;
    const own = row.get(from)!;
    const free = (r: number) => {
      for (let c = c0 + 1; c < c1; c++) if (taken(c).has(r)) return false;
      return r === own || !taken(c0).has(r);
    };
    let r = own;
    while (!free(r)) r++;
    for (let c = r === own ? c0 + 1 : c0; c < c1; c++) reserve(c, r);
    corridors.set(key, r);
  };
  // The row a link arrives on: its corridor's, else its source's.
  const arrival = (from: Id, to: Id) => corridors.get(linkKey(from, to)) ?? row.get(from)!;
  const visit = (id: Id) => {
    for (const s of dag.get(id)!) {
      corridor(id, s);
      if (row.has(s) || pred.get(s)!.some((p) => !row.has(p))) continue;
      place(s, Math.min(...pred.get(s)!.map((p) => arrival(p, s))));
      visit(s);
    }
  };
  for (const id of ids) {
    if (pred.get(id)!.length || row.has(id)) continue;
    place(id, rows);
    visit(id);
  }
  return { column, row, corridors };
}

export interface ActivityPlaced extends Placed {
  /** The links that go forward (to a later column), by `linkKey`. */
  links: Map<string, ActivityLink>;
}

export function layoutActivity(items: Item[], links: Link[], layout: Layout): ActivityPlaced {
  const { column, row, corridors } = activityGrid(items.map((it) => it.id), links);
  const ax = axis(layout.direction);
  // Cell sizes: columns as wide as their widest box (along the main axis), rows as high as their highest.
  const along: number[] = [];
  const across: number[] = [];
  const rowCount = Math.max(0, ...row.values(), ...corridors.values()) + 1;
  for (let r = 0; r < rowCount; r++) across[r] = 0;
  for (const it of items) {
    const { W, H } = ax.size(it.width, it.height);
    const c = column.get(it.id)!;
    const r = row.get(it.id)!;
    along[c] = Math.max(along[c] ?? 0, H);
    across[r] = Math.max(across[r] ?? 0, W);
  }
  const starts = (sizes: number[], gap: number) => {
    const out: number[] = [];
    let at = 0;
    for (let i = 0; i < sizes.length; i++) {
      out.push(at);
      at += (sizes[i] ?? 0) + gap;
    }
    return out;
  };
  const mStart = starts(along, layout.levelGap);
  const cStart = starts(across, layout.siblingGap);
  const centers = new Map<Id, Point>();
  for (const it of items) {
    const c = column.get(it.id)!;
    const r = row.get(it.id)!;
    // The box centered in its cell; then the frame center inside the box.
    const { W, H } = ax.size(it.width, it.height);
    const box = ax.rect(cStart[r] + (across[r] - W) / 2, mStart[c] + (along[c] - H) / 2, W, H);
    centers.set(it.id, { x: box.x + it.ax, y: box.y + it.ay });
  }
  // Links forward: the middle of the gaps they turn in, and their corridors.
  const gapAfter = (c: number) => mStart[c] + along[c] + layout.levelGap / 2;
  const out = new Map<string, ActivityLink>();
  for (const [from, to] of links) {
    const c0 = column.get(from);
    const c1 = column.get(to);
    if (c0 === undefined || c1 === undefined || c1 <= c0) continue;
    const a = ax.toL(centers.get(from)!);
    const b = ax.toL(centers.get(to)!);
    const link: ActivityLink = { drop: gapAfter(c0) - a.m, turn: gapAfter(c1 - 1) - b.m };
    const r = corridors.get(linkKey(from, to));
    // An empty corridor row has no height: the corridor runs in the middle of its two gaps.
    if (r !== undefined) link.corridor = cStart[r] + across[r] / 2 - a.c;
    out.set(linkKey(from, to), link);
  }
  return { centers, links: out };
}
