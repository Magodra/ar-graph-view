import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphModel } from "./model";
import { ResolvedShape, ShapeRegistry, frameSize, globalShapes, polygonBoundary, type ShapeDefinition } from "./shapes";

/** The star from examples/custom-shapes.html. */
const star: ShapeDefinition = {
  polygon(w, h, o) {
    const points = o.points as number;
    const R = Math.min(w, h) / 2;
    const r = R * (o.inner as number);
    const corners: [number, number][] = [];
    for (let i = 0; i < points * 2; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / points;
      const d = i % 2 === 0 ? R : r;
      corners.push([w / 2 + d * Math.cos(a), h / 2 + d * Math.sin(a)]);
    }
    return corners;
  },
  contentBox(w, h, o) {
    const s = (Math.min(w, h) / 2) * (o.inner as number) * Math.cos(Math.PI / (o.points as number)) * Math.SQRT2;
    return { x: (w - s) / 2, y: (h - s) / 2, width: s, height: s };
  },
  aspect: 1,
  options: { points: 5, inner: 0.5 },
};

/** Whether a point is inside a polygon (ray casting). */
function inside(poly: [number, number][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const registry = () => {
  const r = new ShapeRegistry(globalShapes);
  r.register("star", star);
  return r;
};

afterEach(() => {
  globalShapes.unregister("star");
  vi.restoreAllMocks();
});

describe("built-in shapes", () => {
  const shapes = new ShapeRegistry();
  const shape = (name: string, options = {}) => new ResolvedShape(name, shapes.get(name)!, options);

  it("rect boundary ends on the sides", () => {
    expect(shape("rect").boundary(100, 50, 1, 0)).toEqual({ x: 50, y: 0 });
    expect(shape("rect").boundary(100, 50, 0, -1)).toEqual({ x: 0, y: -25 });
    const corner = shape("rect").boundary(100, 50, 2, 1);
    expect(corner.x).toBeCloseTo(50);
    expect(corner.y).toBeCloseTo(25);
  });

  it("circle content box is the inscribed square, and edges end on the circle", () => {
    const box = shape("circle").contentBox(100, 100);
    expect(box.width).toBeCloseTo(100 / Math.SQRT2);
    expect(box.x).toBeCloseTo((100 - 100 / Math.SQRT2) / 2);
    const b = shape("circle").boundary(100, 100, 1, 1);
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(50, 0);
  });

  it("diamond, hexagon and octagon content boxes are inside the outline", () => {
    for (const name of ["diamond", "hexagon", "octagon", "ellipse", "pill"]) {
      const s = shape(name);
      const poly = s.polygon(120, 80);
      const box = s.contentBox(120, 80);
      for (const [x, y] of [[box.x + 0.5, box.y + 0.5], [box.x + box.width - 0.5, box.y + 0.5], [box.x + 0.5, box.y + box.height - 0.5], [box.x + box.width - 0.5, box.y + box.height - 0.5]]) {
        expect(inside(poly, x, y), `${name} corner ${x},${y}`).toBe(true);
      }
    }
  });

  it("octagon corner follows the corner option", () => {
    const poly = shape("octagon", { corner: 10 }).polygon(100, 60);
    expect(poly[0]).toEqual([10, 0]);
  });

  it("a shape without a path draws its polygon", () => {
    expect(shape("diamond").path(10, 10)).toBe("M 5 0 L 10 5 L 5 10 L 0 5 Z");
    expect(shape("none").path(10, 10)).toBe("");
  });

  it("polygonBoundary from the center", () => {
    expect(polygonBoundary([[0, 0], [10, 0], [10, 10], [0, 10]], 10, 10, 0, 0)).toEqual({ x: 0, y: 0 });
  });
});

describe("a registered star", () => {
  const s = () => {
    const r = registry();
    return new ResolvedShape("star", r.get("star")!, {});
  };

  it("has 2 × points corners, the first straight up", () => {
    const poly = s().polygon(100, 100);
    expect(poly).toHaveLength(10);
    expect(poly[0][0]).toBeCloseTo(50);
    expect(poly[0][1]).toBeCloseTo(0);
  });

  it("boundary: a tip straight up, the inner corner at 36°", () => {
    const up = s().boundary(100, 100, 0, -1);
    expect(up.x).toBeCloseTo(0);
    expect(up.y).toBeCloseTo(-50);
    const a = -Math.PI / 2 + Math.PI / 5;
    const inner = s().boundary(100, 100, Math.cos(a), Math.sin(a));
    expect(Math.hypot(inner.x, inner.y)).toBeCloseTo(25);
  });

  it("content box: centered, square, about 28.6 wide, inside the star", () => {
    const shape = s();
    const box = shape.contentBox(100, 100);
    expect(box.width).toBeCloseTo(25 * Math.cos(Math.PI / 5) * Math.SQRT2);
    expect(box.width).toBeCloseTo(28.6, 1);
    expect(box.width).toBe(box.height);
    expect(box.x + box.width / 2).toBeCloseTo(50);
    const poly = shape.polygon(100, 100);
    for (const [x, y] of [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]]) {
      expect(inside(poly, x, y)).toBe(true);
    }
  });

  it("aspect 1: a requested 160 × 100 frame becomes 160 × 160", () => {
    expect(frameSize({ shape: s(), body: { width: 10, height: 10 }, padding: 0, width: 160, height: 100, minWidth: 0, minHeight: 0 })).toEqual({ width: 160, height: 160 });
  });

  it("auto size: grows until a 60 × 20 body fits the content box", () => {
    const shape = s();
    const size = frameSize({ shape, body: { width: 60, height: 20 }, padding: 0, minWidth: 0, minHeight: 0 });
    expect(size.width).toBe(size.height);
    const box = shape.contentBox(size.width, size.height);
    expect(box.width).toBeGreaterThanOrEqual(60 - 0.01);
    expect(box.width).toBeLessThan(62);
  });

  it("options: style options reach the polygon over the defaults", () => {
    const r = registry();
    const shape = new ResolvedShape("star", r.get("star")!, { points: 8 });
    expect(shape.options).toEqual({ points: 8, inner: 0.5 });
    expect(shape.polygon(100, 100)).toHaveLength(16);
  });

  it("parse(): a wrong option type or an unknown option is an error", () => {
    const shapes = registry();
    const data = (style: object) => ({ nodes: [{ id: 1, style: { shape: "star", ...style } }] });
    expect(() => GraphModel.parse(data({ points: 8 }), { shapes })).not.toThrow();
    expect(() => GraphModel.parse(data({ points: "8" }), { shapes })).toThrow(/points.*number/);
    expect(() => GraphModel.parse(data({ spikes: 3 }), { shapes })).toThrow(/unknown style property "spikes"/);
    expect(() => GraphModel.parse({ nodes: [{ id: 1, style: { shape: "blob" } }] }, { shapes })).toThrow(/unknown shape/);
  });

  it("built-in names can't be replaced; a per-view shape doesn't leak", () => {
    const a = new ShapeRegistry(globalShapes);
    const b = new ShapeRegistry(globalShapes);
    expect(() => a.register("circle", star)).toThrow(/built-in/);
    a.register("star", star);
    expect(a.has("star")).toBe(true);
    expect(b.has("star")).toBe(false);
    globalShapes.register("star", star);
    expect(b.has("star")).toBe(true);
  });

  it("a path shape needs a boundary", () => {
    expect(() => new ShapeRegistry().register("cloud", { path: () => "M 0 0" })).toThrow(/boundary/);
  });

  it("a throwing polygon draws a rectangle", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shape = new ResolvedShape("bad", { polygon: () => { throw new Error("no"); } }, {});
    expect(shape.polygon(10, 20)).toEqual([[0, 0], [10, 0], [10, 20], [0, 20]]);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("frameSize", () => {
  const shapes = new ShapeRegistry();
  it("fits the body plus padding, within minimums", () => {
    const rect = new ResolvedShape("rect", shapes.get("rect")!, {});
    expect(frameSize({ shape: rect, body: { width: 50, height: 10 }, padding: 8, minWidth: 40, minHeight: 32 })).toEqual({ width: 66, height: 32 });
  });
  it("an ellipse is √2 larger than its body", () => {
    const e = new ResolvedShape("ellipse", shapes.get("ellipse")!, {});
    const size = frameSize({ shape: e, body: { width: 100, height: 40 }, padding: 0, minWidth: 0, minHeight: 0 });
    expect(size.width).toBe(Math.ceil(100 * Math.SQRT2));
    expect(size.height).toBe(Math.ceil(40 * Math.SQRT2));
  });
});
