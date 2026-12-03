import { describe, expect, it } from "vitest";
import { anchorToward, anchoredRoute, arrowPath, endOf, midpoint, route, routePath, shortenEnd, treeRoute, type Frame } from "./edges";
import { ResolvedShape, ShapeRegistry } from "./shapes";

const shapes = new ShapeRegistry();
const frame = (x: number, y: number, shape = "rect", width = 100, height = 40): Frame => ({ x, y, width, height, shape: new ResolvedShape(shape, shapes.get(shape)!, {}) });

describe("anchored ends", () => {
  it("anchorToward scales onto the frame's box and snaps to the middle of a side", () => {
    const f = frame(0, 0); // 100 × 40
    expect(anchorToward(f, { x: 200, y: 0 })).toEqual({ x: 1, y: 0 });
    expect(anchorToward(f, { x: 25, y: 40 })).toEqual({ x: 0.25, y: 1 });
    expect(anchorToward(f, { x: 2, y: -40 })).toEqual({ x: 0, y: -1 });
    expect(anchorToward(f, { x: 0, y: 0 })).toBeNull();
  });

  it("elbow: leaves and enters square to the anchored sides; a free end faces the other", () => {
    const a = frame(0, 0);
    const b = frame(300, 200);
    // Right side of a to the top of b: one bend.
    expect(anchoredRoute(a, b, "orthogonal", { x: 1, y: 0 }, { x: 0, y: -1 }).points).toEqual([{ x: 50, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 180 }]);
    // Bottom of a; b free: the middle of b's side facing that point (its top), two bends.
    expect(anchoredRoute(a, b, "orthogonal", { x: 0, y: 1 }).points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 180 }]);
    // A corner-ish anchor on a rectangle ends on its outline.
    expect(anchoredRoute(a, b, "straight", { x: 1, y: 1 }).points[0]).toEqual({ x: 50, y: 20 });
    expect(anchoredRoute(a, b, "curved", { x: 1, y: 0 }, { x: -1, y: 0 }).kind).toBe("cubic");
    // Both on the right sides: out past the further one, then back in.
    expect(anchoredRoute(a, b, "orthogonal", { x: 1, y: 0 }, { x: 1, y: 0 }).points).toEqual([{ x: 50, y: 0 }, { x: 370, y: 0 }, { x: 370, y: 200 }, { x: 350, y: 200 }]);
    // Right side of a to the left side of b when b is to the left: step out, across between them, step in.
    const left = frame(-300, 200);
    expect(anchoredRoute(a, left, "orthogonal", { x: 1, y: 0 }, { x: 1, y: 0 }).points).toEqual([{ x: 50, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 200 }, { x: -250, y: 200 }]);
    // Right side of a to the top of b when b is to the left: around, never back through a.
    const around = anchoredRoute(a, left, "orthogonal", { x: 1, y: 0 }, { x: 0, y: -1 }).points;
    expect(around[1]).toEqual({ x: 70, y: 0 });
    expect(around[around.length - 1]).toEqual({ x: -300, y: 180 });
  });
});

describe("routing", () => {
  it("straight edges end on the outlines", () => {
    const r = route(frame(0, 0), frame(300, 0), "straight");
    expect(r.points).toEqual([{ x: 50, y: 0 }, { x: 250, y: 0 }]);
    const c = route(frame(0, 0, "circle", 100, 100), frame(300, 0, "circle", 100, 100), "straight");
    expect(c.points[0].x).toBeCloseTo(50, 0);
  });

  it("curved and bowed edges are cubic", () => {
    expect(route(frame(0, 0), frame(300, 100), "curved").kind).toBe("cubic");
    const a = route(frame(0, 0), frame(300, 0), "straight", 20);
    const b = route(frame(0, 0), frame(300, 0), "straight", -20);
    expect(midpoint(a).y).not.toBeCloseTo(midpoint(b).y);
  });

  it("orthogonal edges run between facing sides", () => {
    const r = route(frame(0, 0), frame(300, 100), "orthogonal");
    expect(r.points[0]).toEqual({ x: 50, y: 0 });
    expect(r.points[3]).toEqual({ x: 250, y: 100 });
    expect(r.points[1].x).toBe(r.points[2].x);
  });

  it("tree edges: a bus for rows, a spine for columns", () => {
    const bus = treeRoute(frame(0, 0), frame(-80, 100), { arrangement: "row", direction: "down", indent: 24 });
    expect(bus.points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 50 }, { x: -80, y: 50 }, { x: -80, y: 80 }]);
    const spine = treeRoute(frame(0, 0), frame(24, 80), { arrangement: "column", direction: "down", indent: 24 });
    expect(spine.points).toEqual([{ x: -38, y: 20 }, { x: -38, y: 80 }, { x: -26, y: 80 }]);
    const hangRight = treeRoute(frame(0, 0), frame(124, 80), { arrangement: "right", direction: "down", indent: 24 });
    expect(hangRight.points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 80 }, { x: 74, y: 80 }]);
    const hangLeft = treeRoute(frame(0, 0), frame(-124, 80), { arrangement: "both", direction: "down", indent: 24 });
    expect(hangLeft.points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 80 }, { x: -74, y: 80 }]);
    const info = { arrangement: "row" as const, direction: "down" as const, indent: 24, levelGap: 48, assistants: new Set(["x"]), bus: 128 };
    expect(treeRoute(frame(0, 0), frame(-124, 64), info, true).points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 64 }, { x: -74, y: 64 }]);
    // The row's bus is where the layout put it (here below the assistants), shared by all children:
    const busY = (childY: number) => treeRoute(frame(0, 0), frame(-80, childY), info).points[1].y;
    expect(busY(172)).toBe(128);
    expect(busY(272)).toBe(128); // a child moved down: a longer drop
    expect(busY(100)).toBe(68); // moved up past the bus: the bus follows, a quarter level gap above it
    expect(busY(20)).toBe(32); // but stays a quarter level gap below the parent
    const right = treeRoute(frame(0, 0), frame(200, 0), { arrangement: "row", direction: "right", indent: 24 });
    expect(right.points[0]).toEqual({ x: 50, y: 0 });
    expect(right.points[3]).toEqual({ x: 150, y: 0 });
  });
});

describe("arrows", () => {
  it("shortens the line by the arrow and points along it", () => {
    const r = route(frame(0, 0), frame(300, 0), "straight");
    const { tip, dir } = endOf(r);
    expect(tip).toEqual({ x: 250, y: 0 });
    expect(dir).toEqual({ x: 1, y: 0 });
    expect(shortenEnd(r, 10).points[1]).toEqual({ x: 240, y: 0 });
    expect(arrowPath("arrow", tip, dir, 10)?.fill).toBe("stroke");
    expect(arrowPath("open_diamond", tip, dir, 10)?.fill).toBe("background");
    expect(arrowPath("none", tip, dir, 10)).toBeNull();
  });

  it("writes path data", () => {
    expect(routePath({ kind: "poly", points: [{ x: 0, y: 0 }, { x: 1.25, y: 2 }] })).toBe("M 0 0 L 1.3 2");
  });
});
