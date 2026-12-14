import { describe, expect, it } from "vitest";
import { activityPorts, activityRoute, anchorToward, bentRoute, isOrthogonal, moveSegment, pullSegment, reduceBends, reduceCorners, pieceMiddle, pieces, reverse, sidePoint, throughRoute, spreadLanes, anchoredRoute, arrowPath, endOf, midpoint, route, routePath, shortenEnd, treeRoute, type Frame } from "./edges";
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

describe("bends", () => {
  const a = frame(0, 0); // 100 × 40
  const b = frame(300, 200);

  it("moveSegment: moves a segment's corners across; a single segment gets one bend", () => {
    const pts = [{ x: 0, y: 20 }, { x: 0, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 180 }];
    // The middle (horizontal) segment down by 30.
    expect(moveSegment(pts, 1, 30)).toEqual([{ x: 0, y: 130 }, { x: 300, y: 130 }]);
    // The first (vertical) segment right by 20: only its inner corner moves.
    expect(moveSegment(pts, 0, 20)).toEqual([{ x: 20, y: 100 }, { x: 300, y: 100 }]);
    // One straight segment: one bend at its moved middle.
    expect(moveSegment([{ x: 50, y: 0 }, { x: 250, y: 0 }], 0, 15)).toEqual([{ x: 150, y: 15 }]);
  });

  it("reduceBends: a bend in line with its neighbours goes, and the check repeats", () => {
    const start = { x: 0, y: 0 };
    const end = { x: 300, y: 0 };
    // Within 6 px of the line from start to end: dropped; further off: kept.
    expect(reduceBends(start, end, [{ x: 150, y: 4 }], 6)).toEqual([]);
    expect(reduceBends(start, end, [{ x: 150, y: 20 }], 6)).toEqual([{ x: 150, y: 20 }]);
    // Moving the second bend in line puts the first in line too: both go.
    expect(reduceBends(start, end, [{ x: 100, y: 3 }, { x: 200, y: 0 }], 6)).toEqual([]);
    // A neighbour brought in line: only that one goes.
    expect(reduceBends(start, end, [{ x: 100, y: 100 }, { x: 150, y: 101 }, { x: 200, y: 100 }], 6)).toEqual([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  });

  it("reduceCorners: a short inner step joins the parallel segments around it, at the one not moved", () => {
    // A staircase: right, down 4, right, down, right. The 4 px step goes; the moved segment (2) snaps to segment 0.
    const stairs = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 4 }, { x: 200, y: 4 }, { x: 200, y: 100 }, { x: 300, y: 100 }];
    expect(reduceCorners(stairs, 2, 6)).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 300, y: 100 }]);
    // Segment 0 moved instead: it snaps to segment 2.
    expect(reduceCorners(stairs, 0, 6)[0]).toEqual({ x: 0, y: 4 });
    // A detour pulled back in: both steps go, a straight line is left.
    const detour = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 3 }, { x: 200, y: 3 }, { x: 200, y: 0 }, { x: 300, y: 0 }];
    expect(reduceCorners(detour, 2, 6)).toEqual([{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    // Steps at the ends stay: they attach the edge to its nodes.
    const ends = [{ x: 0, y: 0 }, { x: 0, y: 3 }, { x: 300, y: 3 }, { x: 300, y: 200 }];
    expect(reduceCorners(ends, null, 6)).toEqual(ends);
  });

  it("pullSegment: pulls a section out of a segment into a three-sided detour", () => {
    const pts = [{ x: 0, y: 20 }, { x: 0, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 180 }];
    // The middle (horizontal, 300 long) segment: a 100 wide section around x = 150, pulled down 40.
    expect(pullSegment(pts, 1, 40)).toEqual([
      { x: 0, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 140 }, { x: 200, y: 140 }, { x: 200, y: 100 }, { x: 300, y: 100 },
    ]);
    // A given width; the route through the bends keeps the rest of the path.
    const bends = pullSegment(pts, 1, -30, 60);
    expect(bentRoute(a, b, bends).points).toEqual([pts[0], ...bends, pts[3]]);
    // A single straight segment: the detour's four corners are the bends; the ends stay put.
    const one = pullSegment([{ x: 0, y: 20 }, { x: 0, y: 180 }], 0, 50);
    expect(one).toHaveLength(4);
    expect(bentRoute(a, frame(0, 200), one).points).toEqual([{ x: 0, y: 20 }, ...one, { x: 0, y: 180 }]);
  });

  it("bentRoute: runs through the bends, the ends square to the sides and lined up with them", () => {
    // A bus at y = 130: down from a's bottom, across, down into b's top.
    expect(bentRoute(a, b, [{ x: 0, y: 130 }, { x: 300, y: 130 }]).points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 130 }, { x: 300, y: 130 }, { x: 300, y: 180 }]);
    // The first segment moved right: it leaves a's bottom there.
    expect(bentRoute(a, b, [{ x: 20, y: 100 }, { x: 300, y: 100 }]).points[0]).toEqual({ x: 20, y: 20 });
    // Moved past a's side: leaves from inside the frame's width, then over to the bend.
    expect(bentRoute(a, b, [{ x: 120, y: 100 }, { x: 300, y: 100 }]).points.slice(0, 3)).toEqual([{ x: 40, y: 20 }, { x: 40, y: 100 }, { x: 300, y: 100 }]);
    // One bend: an L, each end across from it.
    expect(bentRoute(a, b, [{ x: 300, y: 0 }]).points).toEqual([{ x: 50, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 180 }]);
    // Bends out of line get a corner between them.
    expect(isOrthogonal(bentRoute(a, b, [{ x: 0, y: 100 }, { x: 150, y: 150 }]))).toBe(true);
    // An anchored end leaves from its anchor, square to its side.
    expect(bentRoute(a, b, [{ x: 200, y: 100 }, { x: 300, y: 100 }], { x: 1, y: 0 }).points.slice(0, 3)).toEqual([{ x: 50, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }]);
  });

  it("throughRoute: straight edges are a polyline through the bends, ends facing the nearest bend", () => {
    const r = throughRoute(a, b, "straight", [{ x: 0, y: 100 }, { x: 300, y: 100 }]);
    expect(r).toEqual({ kind: "poly", points: [{ x: 0, y: 20 }, { x: 0, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 180 }] });
    // An anchored end sits at its anchor.
    expect(throughRoute(a, b, "straight", [{ x: 150, y: 100 }], { x: 1, y: 0 }).points[0]).toEqual({ x: 50, y: 0 });
  });

  it("throughRoute: curved edges are a chain of cubic pieces passing through every bend", () => {
    const bends = [{ x: 100, y: 100 }, { x: 200, y: 50 }];
    const r = throughRoute(a, b, "curved", bends);
    expect(r.kind).toBe("cubic");
    expect(r.points).toHaveLength(10); // three pieces
    expect(r.points[3]).toEqual(bends[0]);
    expect(r.points[6]).toEqual(bends[1]);
    // Smooth at a bend: the control points on either side are in line with it.
    const [c2, p, c1] = [r.points[2], r.points[3], r.points[4]];
    expect((p.x - c2.x) * (c1.y - p.y) - (p.y - c2.y) * (c1.x - p.x)).toBeCloseTo(0, 6);
    expect(pieces(r)).toHaveLength(3);
    expect(pieceMiddle([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toEqual({ x: 5, y: 0 });
    // Reversing a chain keeps it a chain through the same points.
    expect(reverse(r).points[6]).toEqual(bends[0]);
    // An anchored curve leaves square to the anchor's side.
    const anchored = throughRoute(a, b, "curved", bends, { x: 1, y: 0 });
    expect(anchored.points[1].y).toBe(anchored.points[0].y);
    expect(anchored.points[1].x).toBeGreaterThan(anchored.points[0].x);
  });

  it("sidePoint: where a line across the frame meets the outline", () => {
    expect(sidePoint(a, true, 1, 20)).toEqual({ x: 20, y: 20 });
    expect(sidePoint(a, false, -1, 5)).toEqual({ x: -50, y: 5 });
    // A diamond (100 × 40): at x = 25 the bottom edge is halfway up.
    const d = sidePoint(frame(0, 0, "diamond"), true, 1, 25);
    expect(d.x).toBe(25);
    expect(d.y).toBeCloseTo(10, 3);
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

describe("activity network routing", () => {
  it("runs along the source's row and turns in the gap before the target", () => {
    // Columns 148 apart with a 48 gap: the turn is 24 before the target's left side.
    expect(activityRoute(frame(0, 0), frame(296, 112), "right", 48)!.points).toEqual([{ x: 50, y: 0 }, { x: 222, y: 0 }, { x: 222, y: 112 }, { x: 246, y: 112 }]);
    expect(activityRoute(frame(0, 0), frame(148, 0), "right", 48)!.points).toEqual([{ x: 50, y: 0 }, { x: 98, y: 0 }]);
    expect(activityRoute(frame(0, 0), frame(0, 200), "down", 48)!.points).toEqual([{ x: 0, y: 20 }, { x: 0, y: 180 }]);
    // Through a corridor one row (56) down: drop in the gap after the source, along, then up to the target.
    expect(activityRoute(frame(0, 0), frame(444, 0), "right", 48, { drop: 74, turn: -74, corridor: 56 })!.points).toEqual([
      { x: 50, y: 0 }, { x: 74, y: 0 }, { x: 74, y: 56 }, { x: 370, y: 56 }, { x: 370, y: 0 }, { x: 394, y: 0 },
    ]);
    // A corridor on the source's row (0) is a plain route.
    expect(activityRoute(frame(0, 0), frame(444, 56), "right", 48, { drop: 74, turn: -74, corridor: 0 })!.points).toEqual([{ x: 50, y: 0 }, { x: 370, y: 0 }, { x: 370, y: 56 }, { x: 394, y: 56 }]);
    // A target that isn't ahead: no activity route (routed as other edges).
    expect(activityRoute(frame(300, 0), frame(0, 100), "right", 48)).toBeNull();
    // Ports: leaving 14 px below the middle, arriving 14 px above it.
    const ported = activityRoute(frame(0, 0), frame(148, 100), "right", 48, undefined, { out: 14, into: -14 })!.points;
    expect([ported[0].y, ported[ported.length - 1].y]).toEqual([14, 86]);
  });

  it("gives each layer its own port at each side of a node, ordered by where the edges go", () => {
    const e = (from: string, to: string, layer: string, a: Frame, b: Frame) => ({ from, to, layer, a, b, direction: "right" as const });
    const t1 = frame(0, 0, "rect", 100, 60);
    const t2 = frame(148, 0, "rect", 100, 60);
    const t3 = frame(148, 100, "rect", 100, 60);
    const t4 = frame(296, 100, "rect", 100, 60);
    const ports = activityPorts([
      e("t1", "t2", "deps", t1, t2), // straight: stays at the middle
      e("t1", "t3", "deps", t1, t3), // shares deps' point out of t1
      e("t1", "t3", "seq", t1, t3), // its own point, below (it goes down)
      e("t2", "t4", "seq", t2, t4), // alone out of t2 and into t4: middle
    ]);
    expect(ports.map((p) => p.out)).toEqual([0, 0, 14, 0]);
    // Into t3, both from above: the deps point (first seen) above the seq point, which is at the middle.
    expect(ports.map((p) => p.into)).toEqual([0, -14, 0, 0]);
    // Out of t2 on two layers, one straight and one down: the straight one at the middle, the other below.
    const two = activityPorts([e("t2", "x", "deps", t2, frame(444, 0, "rect", 100, 60)), e("t2", "t4", "seq", t2, t4)]);
    expect(two.map((p) => p.out)).toEqual([0, 14]);
  });

  it("spreads turns that overlap in one gap into lanes; edges from one node or into one node share theirs", () => {
    // In the gap at x 222: a -> c (rows 0 to 2) and b -> d (rows 1 to 3) overlap; a -> e shares a's turn.
    const poly = (...pts: [number, number][]) => ({ kind: "poly" as const, points: pts.map(([x, y]) => ({ x, y })) });
    const edge = (from: string, to: string, route: ReturnType<typeof poly>, layer = "links") => ({ route, from, to, layer, direction: "right" as const, gap: 48, group: 0 });
    const out = spreadLanes([
      edge("a", "c", poly([50, 0], [222, 0], [222, 112], [246, 112])),
      edge("b", "d", poly([50, 56], [222, 56], [222, 168], [246, 168])),
      edge("a", "e", poly([50, 0], [222, 0], [222, 56], [246, 56])),
      edge("a", "c", poly([50, 0], [222, 0], [222, 112], [246, 112]), "other"),
    ]);
    const xs = out.map((r) => Math.round(r.points[1].x * 10) / 10);
    // Four lanes, 9.6 px apart around the middle, ordered so none cross: b -> d (ends lowest), a -> c,
    // a -> c on the other layer, then a -> e (ends highest, so it would cross the others' turns if it were left of them).
    expect(xs).toEqual([217.2, 207.6, 236.4, 226.8]);
    expect(out[0].points.map((p) => p.y)).toEqual([0, 0, 112, 112]);
  });

  it("orders lanes so that edges from one side don't cross: the edge ending higher is nearer the target", () => {
    const poly = (...pts: [number, number][]) => ({ kind: "poly" as const, points: pts.map(([x, y]) => ({ x, y })) });
    const edge = (from: string, to: string, layer: string, route: ReturnType<typeof poly>) => ({ route, from, to, layer, direction: "right" as const, gap: 48, group: 0 });
    // Two edges from one task to one task on two layers (spread apart by 14 px): the upper one turns right of the lower one.
    const [upper, lower] = spreadLanes([
      edge("a", "b", "deps", poly([50, 0], [222, 0], [222, 100], [246, 100])),
      edge("a", "b", "seq", poly([50, 14], [222, 14], [222, 114], [246, 114])),
    ]);
    expect(upper.points[1].x).toBeGreaterThan(lower.points[1].x);
    // Going up: the edge ending lower is nearer the target.
    const [up1, up2] = spreadLanes([
      edge("a", "b", "deps", poly([50, 100], [222, 100], [222, 0], [246, 0])),
      edge("a", "b", "seq", poly([50, 114], [222, 114], [222, 14], [246, 14])),
    ]);
    expect(up2.points[1].x).toBeGreaterThan(up1.points[1].x);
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
