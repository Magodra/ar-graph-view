import type { Arrangement, Direction, Id, Point, Rect } from "../types";

/**
 * What a layout algorithm places: a box (a node's frame plus its outside
 * labels, or a whole sub-block) with the frame center at (ax, ay) inside it.
 */
export interface Item {
  id: Id;
  width: number;
  height: number;
  ax: number;
  ay: number;
  /** Children in this block, in order (hierarchy only). */
  children: Id[];
  /** The arrangement of this item's children, overriding the layout's (hierarchy only). */
  arrange?: Arrangement;
  /** Placed as an assistant of its parent (hierarchy only). */
  assistant?: boolean;
  /** A stored position (frame center, block coordinates) that fixes the item (network, manual). */
  fixed?: Point;
}

/** A link between two items that pulls in a network layout. */
export type Link = [Id, Id];

export interface Placed {
  /** Frame centers, in block coordinates. */
  centers: Map<Id, Point>;
}

/** The item's box for a given center. */
export const boxAt = (item: Item, center: Point): Rect => ({
  x: center.x - item.ax,
  y: center.y - item.ay,
  width: item.width,
  height: item.height,
});

/**
 * The logical axes of a hierarchy direction: `c` across the levels, `m` along
 * them (down the levels for `down`). Points and sizes convert both ways.
 */
export interface Axis {
  toL(p: Point): { c: number; m: number };
  fromL(c: number, m: number): Point;
  /** Logical size (cross, main) of a real size. */
  size(width: number, height: number): { W: number; H: number };
  /** The real rectangle of a logical box. */
  rect(c: number, m: number, W: number, H: number): Rect;
  /** A real rectangle in logical terms. */
  rectToL(r: Rect): { c: number; m: number; W: number; H: number };
}

export function axis(direction: Direction): Axis {
  const vertical = direction === "down" || direction === "up";
  const flip = direction === "up" || direction === "left";
  return {
    toL: (p) => (vertical ? { c: p.x, m: flip ? -p.y : p.y } : { c: p.y, m: flip ? -p.x : p.x }),
    fromL: (c, m) => (vertical ? { x: c, y: flip ? -m : m } : { x: flip ? -m : m, y: c }),
    size: (width, height) => (vertical ? { W: width, H: height } : { W: height, H: width }),
    rect: (c, m, W, H) => {
      const mStart = flip ? -(m + H) : m;
      return vertical ? { x: c, y: mStart, width: W, height: H } : { x: mStart, y: c, width: H, height: W };
    },
    rectToL: (r) => {
      if (vertical) return { c: r.x, m: flip ? -(r.y + r.height) : r.y, W: r.width, H: r.height };
      return { c: r.y, m: flip ? -(r.x + r.width) : r.x, W: r.height, H: r.width };
    },
  };
}
