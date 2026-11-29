/**
 * Node shapes: a registry, and the built-in shapes registered through it.
 * A shape gives its outline (a polygon, or an SVG path), the content box where
 * the body goes, and where a line from the center leaves the outline.
 */
import type { Point, Rect } from "./types";

export type ShapeOptions = Record<string, unknown>;

export interface ShapeDefinition {
  /** Corners in frame coordinates (0,0 top-left), clockwise. Gives the boundary; draws the outline unless `path` is given. */
  polygon?: (w: number, h: number, options: ShapeOptions) => [number, number][];
  /** SVG path data for the outline. With a `polygon` too, the path draws and the polygon gives the boundary. */
  path?: (w: number, h: number, options: ShapeOptions) => string;
  /** Where the body goes, before padding. Default: the whole frame. */
  contentBox?: (w: number, h: number, options: ShapeOptions) => Rect;
  /** Where a line from the center towards (dx, dy) leaves the outline, relative to the center. Default: from `polygon`. */
  boundary?: (w: number, h: number, dx: number, dy: number, options: ShapeOptions) => Point;
  /** Fixed width / height ratio. */
  aspect?: number;
  /** Extra style properties and their defaults. */
  options?: Record<string, number | string | boolean>;
}

export class ShapeError extends Error {
  constructor(
    readonly code: "conflict" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "ShapeError";
  }
}

const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Polygon approximating an ellipse inscribed in the frame. */
const ellipsePoints = (w: number, h: number, n = 48): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [w / 2 + (w / 2) * Math.cos(a), h / 2 + (h / 2) * Math.sin(a)] as [number, number];
  });

const ellipsePath = (w: number, h: number) =>
  `M ${w / 2} 0 A ${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h} A ${w / 2} ${h / 2} 0 1 1 ${w / 2} 0 Z`;

const roundedPath = (w: number, h: number, r: number) => {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
};

/** Polygon approximating a rounded rectangle (for the boundary). */
const roundedPoints = (w: number, h: number, r: number, steps = 6): [number, number][] => {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const corners: [number, number, number][] = [
    [w - r, r, -Math.PI / 2],
    [w - r, h - r, 0],
    [r, h - r, Math.PI / 2],
    [r, r, Math.PI],
  ];
  const pts: [number, number][] = [];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = start + (i * Math.PI) / 2 / steps;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
};

const rectPoints = (w: number, h: number): [number, number][] => [
  [0, 0],
  [w, 0],
  [w, h],
  [0, h],
];

const hexCorner = (w: number, o: ShapeOptions) => Math.min(num(o.corner, w * 0.25), w / 2);
const octCorner = (w: number, h: number, o: ShapeOptions) => Math.min(num(o.corner, Math.min(w, h) * 0.29), w / 2, h / 2);

const BUILT_INS: Record<string, ShapeDefinition> = {
  rect: { polygon: rectPoints },
  rounded: {
    path: (w, h, o) => roundedPath(w, h, num(o.radius, 6)),
    polygon: (w, h, o) => roundedPoints(w, h, num(o.radius, 6)),
  },
  pill: {
    path: (w, h) => roundedPath(w, h, Math.min(w, h) / 2),
    polygon: (w, h) => roundedPoints(w, h, Math.min(w, h) / 2, 10),
    // Corners on the end arcs at 45°.
    contentBox: (w, h) => {
      const k = (Math.min(w, h) / 2) * (1 - Math.SQRT1_2);
      return { x: k, y: k, width: Math.max(0, w - 2 * k), height: Math.max(0, h - 2 * k) };
    },
  },
  circle: {
    path: ellipsePath,
    polygon: (w, h) => ellipsePoints(w, h),
    contentBox: (w, h) => {
      const s = Math.min(w, h) / Math.SQRT2;
      return { x: (w - s) / 2, y: (h - s) / 2, width: s, height: s };
    },
    aspect: 1,
  },
  ellipse: {
    path: ellipsePath,
    polygon: (w, h) => ellipsePoints(w, h),
    contentBox: (w, h) => ({ x: (w - w / Math.SQRT2) / 2, y: (h - h / Math.SQRT2) / 2, width: w / Math.SQRT2, height: h / Math.SQRT2 }),
  },
  diamond: {
    polygon: (w, h) => [
      [w / 2, 0],
      [w, h / 2],
      [w / 2, h],
      [0, h / 2],
    ],
    contentBox: (w, h) => ({ x: w / 4, y: h / 4, width: w / 2, height: h / 2 }),
  },
  hexagon: {
    polygon: (w, h, o) => {
      const c = hexCorner(w, o);
      return [
        [c, 0],
        [w - c, 0],
        [w, h / 2],
        [w - c, h],
        [c, h],
        [0, h / 2],
      ];
    },
    contentBox: (w, h, o) => {
      const c = hexCorner(w, o);
      return { x: c, y: 0, width: w - 2 * c, height: h };
    },
  },
  octagon: {
    polygon: (w, h, o) => {
      const c = octCorner(w, h, o);
      return [
        [c, 0],
        [w - c, 0],
        [w, c],
        [w, h - c],
        [w - c, h],
        [c, h],
        [0, h - c],
        [0, c],
      ];
    },
    contentBox: (w, h, o) => {
      const c = octCorner(w, h, o);
      return { x: c / 2, y: c / 2, width: w - c, height: h - c };
    },
  },
  none: { polygon: rectPoints, path: () => "" },
};

/** Where a ray from the polygon's frame center towards (dx, dy) crosses it, relative to the center. */
export function polygonBoundary(points: [number, number][], w: number, h: number, dx: number, dy: number): Point {
  const cx = w / 2;
  const cy = h / 2;
  if (dx === 0 && dy === 0) return { x: 0, y: 0 };
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    // Solve center + t·d = a + s·(b - a).
    const ex = bx - ax;
    const ey = by - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - cx) * ey - (ay - cy) * ex) / den;
    const s = ((ax - cx) * dy - (ay - cy) * dx) / den;
    if (t > 0 && s >= -1e-9 && s <= 1 + 1e-9 && t < best) best = t;
  }
  if (!Number.isFinite(best)) return { x: 0, y: 0 };
  return { x: dx * best, y: dy * best };
}

/** A registry of shapes: the global one, or a view's own on top of it. */
export class ShapeRegistry {
  private readonly own = new Map<string, ShapeDefinition>();
  private readonly warned = new Set<string>();

  constructor(private readonly parent?: ShapeRegistry) {}

  register(name: string, definition: ShapeDefinition): void {
    if (typeof name !== "string" || !/^[a-z][\w-]*$/i.test(name)) throw new ShapeError("invalid", `Invalid shape name "${String(name)}"`);
    if (name in BUILT_INS) throw new ShapeError("conflict", `"${name}" is a built-in shape and can't be replaced`);
    if (!definition || (typeof definition.polygon !== "function" && typeof definition.path !== "function")) {
      throw new ShapeError("invalid", `Shape "${name}" needs a polygon or a path`);
    }
    if (typeof definition.polygon !== "function" && typeof definition.boundary !== "function") {
      throw new ShapeError("invalid", `Shape "${name}" has a path, so it needs a boundary`);
    }
    this.own.set(name, definition);
  }

  unregister(name: string): boolean {
    return this.own.delete(name);
  }

  get(name: string): ShapeDefinition | undefined {
    return BUILT_INS[name] ?? this.own.get(name) ?? this.parent?.get(name);
  }

  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  names(): string[] {
    return [...new Set([...Object.keys(BUILT_INS), ...(this.parent?.names() ?? []), ...this.own.keys()])];
  }

  /** The declared type of a shape option, if any registered shape declares it. */
  optionType(option: string): string | undefined {
    for (const name of this.names()) {
      const def = this.get(name)?.options;
      if (def && option in def) return typeof def[option];
    }
    return undefined;
  }

  /** Warns once per name (unknown shapes from CSS). */
  warnOnce(name: string, message: string): void {
    if (this.warned.has(name)) return;
    this.warned.add(name);
    console.warn(message);
  }
}

/** The shapes every view knows: built-ins plus `GraphView.registerShape`. */
export const globalShapes = new ShapeRegistry();

/**
 * A shape bound to one node's options, with safe fallbacks: a shape function
 * that throws is logged and the node is drawn as a rectangle.
 */
export class ResolvedShape {
  readonly definition: ShapeDefinition;
  readonly options: ShapeOptions;

  constructor(
    readonly name: string,
    definition: ShapeDefinition,
    options: ShapeOptions,
  ) {
    this.definition = definition;
    this.options = { ...definition.options, ...options };
  }

  get aspect(): number | undefined {
    return this.definition.aspect;
  }

  private safe<T>(fn: () => T, fallback: () => T): T {
    try {
      return fn();
    } catch (error) {
      console.error(`Shape "${this.name}" failed; drawing a rectangle`, error);
      return fallback();
    }
  }

  polygon(w: number, h: number): [number, number][] {
    const poly = this.definition.polygon;
    return poly ? this.safe(() => poly(w, h, this.options), () => rectPoints(w, h)) : rectPoints(w, h);
  }

  /** SVG path data of the outline. */
  path(w: number, h: number): string {
    const path = this.definition.path;
    if (path) return this.safe(() => path(w, h, this.options), () => pointsToPath(rectPoints(w, h)));
    return pointsToPath(this.polygon(w, h));
  }

  contentBox(w: number, h: number): Rect {
    const box = this.definition.contentBox;
    return box ? this.safe(() => box(w, h, this.options), () => ({ x: 0, y: 0, width: w, height: h })) : { x: 0, y: 0, width: w, height: h };
  }

  boundary(w: number, h: number, dx: number, dy: number): Point {
    const b = this.definition.boundary;
    if (b) return this.safe(() => b(w, h, dx, dy, this.options), () => polygonBoundary(rectPoints(w, h), w, h, dx, dy));
    return polygonBoundary(this.polygon(w, h), w, h, dx, dy);
  }
}

export const pointsToPath = (points: [number, number][]): string =>
  points.length ? `M ${points.map(([x, y]) => `${round(x)} ${round(y)}`).join(" L ")} Z` : "";

const round = (n: number) => Math.round(n * 100) / 100;

export interface FrameInput {
  shape: ResolvedShape;
  /** Measured body size. */
  body: { width: number; height: number };
  padding: number;
  width?: number;
  height?: number;
  minWidth: number;
  minHeight: number;
}

/**
 * The frame size for a body: the smallest frame whose content box (minus
 * padding) holds it, assuming the content box grows in proportion to the frame.
 * A fixed `width` or `height` wins; `aspect` is kept.
 */
export function frameSize(input: FrameInput): { width: number; height: number } {
  const { shape, body, padding, minWidth, minHeight } = input;
  const needW = body.width + 2 * padding;
  const needH = body.height + 2 * padding;
  const fixedW = input.width;
  const fixedH = input.height;
  const aspect = shape.aspect;
  let w = fixedW ?? Math.max(needW, 1);
  let h = fixedH ?? Math.max(needH, 1);
  const keepAspect = () => {
    if (!aspect) return;
    if (fixedW !== undefined && fixedH !== undefined) {
      const m = Math.max(fixedW, fixedH * aspect);
      w = m;
      h = m / aspect;
    } else if (fixedW !== undefined) h = w / aspect;
    else if (fixedH !== undefined) w = h * aspect;
    else {
      const m = Math.max(w, h * aspect);
      w = m;
      h = m / aspect;
    }
  };
  for (let i = 0; i < 8; i++) {
    const box = shape.contentBox(w, h);
    if (fixedW === undefined && box.width > 0) w = (w * needW) / box.width;
    if (fixedH === undefined && box.height > 0) h = (h * needH) / box.height;
    keepAspect();
  }
  if (fixedW === undefined) w = Math.max(w, minWidth);
  if (fixedH === undefined) h = Math.max(h, minHeight);
  keepAspect();
  // Shapes whose content box doesn't grow in proportion: grow until the body fits.
  for (let i = 0; i < 40; i++) {
    const box = shape.contentBox(Math.ceil(w), Math.ceil(h));
    const growW = fixedW === undefined && box.width < needW - 0.5;
    const growH = fixedH === undefined && box.height < needH - 0.5;
    if (!growW && !growH) break;
    if (growW) w += Math.max(1, (needW - box.width) / 2);
    if (growH) h += Math.max(1, (needH - box.height) / 2);
    keepAspect();
  }
  return { width: Math.ceil(w), height: Math.ceil(h) };
}
