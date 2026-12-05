import { describe, expect, it } from "vitest";
import { GraphModel } from "../model";
import { globalShapes } from "../shapes";
import type { GraphData, Id, Point } from "../types";
import { buildBlocks, dragUnit, layoutGraph, type NodeSize } from "./index";
import { layoutNetwork } from "./network";
import { resolveLayout } from "./options";
import type { Item } from "./item";

const parse = (data: GraphData) => GraphModel.parse(data, { shapes: globalShapes });
const size = (width = 100, height = 40): NodeSize => ({ width, height, margins: { top: 0, right: 0, bottom: 0, left: 0 } });
const sizes = (data: GraphData, s = size()) => new Map<Id, NodeSize>(data.nodes.map((n) => [n.id, s]));
const run = (data: GraphData, s?: NodeSize) => layoutGraph(parse(data), sizes(data, s));
const at = (centers: Map<Id, Point>, id: Id) => centers.get(id)!;

const tree = (layout: unknown = "tree"): GraphData => ({
  view: { layout: layout as never },
  nodes: [
    { id: "r" },
    { id: "a", parent: "r" },
    { id: "b", parent: "r" },
    { id: "a1", parent: "a" },
    { id: "a2", parent: "a" },
  ],
});

/** Pairs of frames (100 × 40) that overlap. */
function overlaps(centers: Map<Id, Point>, w = 100, h = 40): string[] {
  const list = [...centers];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (Math.abs(list[i][1].x - list[j][1].x) < w && Math.abs(list[i][1].y - list[j][1].y) < h) out.push(`${String(list[i][0])}/${String(list[j][0])}`);
    }
  }
  return out;
}

describe("hierarchy", () => {
  it("down: levels go down, the parent centered over its children", () => {
    const { centers } = run(tree());
    expect(at(centers, "a").y).toBeGreaterThan(at(centers, "r").y);
    expect(at(centers, "a1").y).toBeGreaterThan(at(centers, "a").y);
    expect(at(centers, "a1").y).toBe(at(centers, "a2").y);
    expect(at(centers, "a").x).toBeCloseTo((at(centers, "a1").x + at(centers, "a2").x) / 2);
    expect(at(centers, "a").y - at(centers, "r").y).toBe(40 + 48);
    // The bus halfway between the levels, from the parent's frame center.
    const { treeInfo } = run(tree());
    expect(treeInfo.get("r")?.bus).toBe(20 + 24);
    expect(treeInfo.get("r")?.busMin).toBe(20 + 12);
    expect(overlaps(centers)).toEqual([]);
  });

  it.each([
    ["up", "y", -1],
    ["right", "x", 1],
    ["left", "x", -1],
  ] as const)("direction %s", (direction, coordinate, sign) => {
    const { centers } = run(tree({ direction }));
    expect(Math.sign(at(centers, "a")[coordinate] - at(centers, "r")[coordinate])).toBe(sign);
    expect(overlaps(centers)).toEqual([]);
  });

  it("column: children stacked under the parent, shifted by indent", () => {
    const { centers } = run(tree({ children: "column", indent: 30 }));
    const r = at(centers, "r");
    const a = at(centers, "a");
    expect(a.x - r.x).toBe(30);
    expect(at(centers, "b").x).toBe(a.x);
    expect(at(centers, "b").y).toBeGreaterThan(at(centers, "a2").y);
    expect(overlaps(centers)).toEqual([]);
  });

  it("right / left hanging: children beside a line down from the parent, `indent` away", () => {
    const right = run(tree({ children: "right" })).centers;
    const r = at(right, "r");
    expect(at(right, "b").x - 50).toBe(r.x + 24);
    expect(at(right, "a").y).toBe(r.y + 20 + 24 + 20);
    expect(at(right, "b").y).toBeGreaterThan(at(right, "a2").y);
    expect(overlaps(right)).toEqual([]);
    const left = run(tree({ children: "left" })).centers;
    expect(at(left, "b").x + 50).toBe(at(left, "r").x - 24);
    expect(at(left, "a").x).toBeLessThan(at(left, "r").x);
    expect(overlaps(left)).toEqual([]);
  });

  it("both: children alternate left and right, a row per pair", () => {
    const d = tree();
    d.nodes.push({ id: "c", parent: "r" });
    const { centers } = run({ ...d, view: { layout: { children: "both" } } });
    const r = at(centers, "r");
    expect(at(centers, "a").x).toBeLessThan(r.x);
    expect(at(centers, "b").x - 50).toBe(r.x + 24);
    expect(at(centers, "a").y).toBe(at(centers, "b").y);
    expect(at(centers, "c").x).toBeLessThan(r.x);
    expect(at(centers, "c").y).toBeGreaterThan(at(centers, "a2").y);
    expect(overlaps(centers)).toEqual([]);
  });

  it("a node's arrange overrides the layout for its own children only", () => {
    const d = tree("tree");
    d.nodes[0].arrange = "right";
    const { centers, treeInfo } = run(d);
    // Subtree boxes hang `indent` right of the line: a's row of children, and the leaf b.
    expect(at(centers, "a1").x - 50).toBe(at(centers, "r").x + 24);
    expect(at(centers, "b").x - 50).toBe(at(centers, "r").x + 24);
    expect(at(centers, "a1").y).toBe(at(centers, "a2").y);
    expect(treeInfo.get("r")?.arrangement).toBe("right");
    expect(treeInfo.get("a")?.arrangement).toBe("row");
    expect(overlaps(centers)).toEqual([]);
  });

  it("assistants: beside the parent's line, between the parent and its other children", () => {
    const d = tree("tree");
    d.nodes.splice(1, 0, { id: "x", parent: "r", assistant: true }, { id: "y", parent: "r", assistant: true });
    const { centers, treeInfo } = run(d);
    const r = at(centers, "r");
    const x = at(centers, "x");
    const y = at(centers, "y");
    expect(x.x + 50).toBe(r.x - 24);
    expect(y.x - 50).toBe(r.x + 24);
    expect(x.y).toBe(r.y + 20 + 24 + 20);
    expect(y.y).toBe(x.y);
    // The other children a level gap below the assistants.
    expect(at(centers, "a").y - 20).toBe(x.y + 20 + 48);
    expect(at(centers, "a").y).toBe(at(centers, "b").y);
    expect(treeInfo.get("r")?.assistants).toEqual(new Set(["x", "y"]));
    // The bus to the other children: half a level gap above them, from r's frame center.
    expect(r.y + treeInfo.get("r")!.bus!).toBe(at(centers, "a").y - 20 - 24);
    expect(overlaps(centers)).toEqual([]);
  });

  it("assistants go right of the line when the other children are a column", () => {
    const d = tree("org");
    d.nodes.push({ id: "ax", parent: "a", assistant: true });
    const { centers } = run(d);
    const a = at(centers, "a");
    expect(at(centers, "ax").x - 50).toBe(a.x + 24);
    expect(at(centers, "a1").y).toBeGreaterThan(at(centers, "ax").y);
    expect(overlaps(centers)).toEqual([]);
  });

  it("org: leaves in a column, managers in a row", () => {
    const { centers } = run(tree("org"));
    expect(at(centers, "a1").x).toBe(at(centers, "a2").x);
    expect(at(centers, "a2").y).toBeGreaterThan(at(centers, "a1").y);
    expect(overlaps(centers)).toEqual([]);
  });

  it("grid: children in columns", () => {
    const data: GraphData = { view: { layout: { preset: "grid", columns: 2 } }, nodes: [{ id: "r" }, ...["a", "b", "c"].map((id) => ({ id, parent: "r" }))] };
    const { centers } = run(data);
    expect(at(centers, "a").y).toBe(at(centers, "b").y);
    expect(at(centers, "c").y).toBeGreaterThan(at(centers, "a").y);
    expect(at(centers, "c").x).toBe(at(centers, "a").x);
    expect(overlaps(centers)).toEqual([]);
  });

  it("wbs: top levels across, packages in columns", () => {
    const data: GraphData = {
      view: { layout: "wbs" },
      nodes: [{ id: "p" }, { id: "1", parent: "p" }, { id: "2", parent: "p" }, { id: "1.1", parent: "1" }, { id: "1.2", parent: "1" }],
    };
    const { centers } = run(data);
    expect(at(centers, "1").y).toBe(at(centers, "2").y);
    expect(at(centers, "1.1").x).toBe(at(centers, "1.2").x);
    expect(at(centers, "1.2").y).toBeGreaterThan(at(centers, "1.1").y);
  });

  it("offsets move a subtree and don't change the rest", () => {
    const base = run(tree()).centers;
    const data = tree();
    data.nodes[1].offset = { x: 10, y: 20 };
    const moved = run(data).centers;
    expect(at(moved, "a")).toEqual({ x: at(base, "a").x + 10, y: at(base, "a").y + 20 });
    expect(at(moved, "a1")).toEqual({ x: at(base, "a1").x + 10, y: at(base, "a1").y + 20 });
    expect(at(moved, "b")).toEqual(at(base, "b"));
  });

  it("is stable: the same data gives the same positions", () => {
    expect([...run(tree()).centers]).toEqual([...run(tree()).centers]);
  });

  it("labels take space", () => {
    const withLabels = { width: 100, height: 40, margins: { top: 0, right: 0, bottom: 20, left: 0 } };
    const plain = run(tree()).centers;
    const labeled = run(tree(), withLabels).centers;
    expect(at(labeled, "a").y - at(labeled, "r").y).toBe(at(plain, "a").y - at(plain, "r").y + 20);
  });
});

describe("blocks", () => {
  const nested = (): GraphData => ({
    view: { layout: "tree" },
    nodes: [
      { id: "r" },
      { id: "d", parent: "r", layout: "list" },
      { id: "d1", parent: "d" },
      { id: "d2", parent: "d1" },
      { id: "x", parent: "r" },
    ],
  });

  it("a node's layout starts a sub-block", () => {
    const tree = buildBlocks(parse(nested()));
    expect(tree.all).toHaveLength(2);
    expect(tree.root.members).toEqual(["r", "d", "x"]);
    expect(tree.all[1]).toMatchObject({ root: "d", members: ["d1", "d2"] });
    expect(tree.owner.get("d1")).toBe(tree.all[1]);
    expect(tree.own.get("d")).toBe(tree.all[1]);
  });

  it("the sub-block keeps its own arrangement, inside its box", () => {
    const { centers, local } = run(nested());
    const d = at(centers, "d");
    // list: each level stacked under its parent, shifted right.
    expect(at(centers, "d1").x).toBeGreaterThan(d.x);
    expect(at(centers, "d1").y).toBeGreaterThan(d.y);
    expect(at(centers, "d2").x).toBeGreaterThan(at(centers, "d1").x);
    expect(at(centers, "d2").y).toBeGreaterThan(at(centers, "d1").y);
    expect(local.get("d1")).toEqual({ x: at(centers, "d1").x - d.x, y: at(centers, "d1").y - d.y });
    expect(overlaps(centers)).toEqual([]);
  });

  it("strict blocks ignore inner offsets and drag as a whole", () => {
    const data = nested();
    data.nodes[2].offset = { x: 500, y: 0 };
    const base = run(nested()).centers;
    expect(at(run(data).centers, "d1")).toEqual(at(base, "d1"));
    const tree = buildBlocks(parse(data));
    expect(dragUnit(tree, "d2")).toBe("d");
    expect(dragUnit(tree, "x")).toBe("x");
    data.view!.layout = { preset: "tree", strict: true };
    expect(dragUnit(buildBlocks(parse(data)), "x")).toBeNull();
  });

  it("a network of strict hierarchies", () => {
    const data: GraphData = {
      view: { layout: "network" },
      nodes: [
        { id: "A", layout: "tree" },
        { id: "a1", parent: "A" },
        { id: "a2", parent: "A" },
        { id: "B", layout: "tree" },
        { id: "b1", parent: "B" },
      ],
      edges: [{ id: "e", from: "a1", to: "b1" }],
    };
    const { centers } = run(data);
    expect(at(centers, "a1").y).toBe(at(centers, "a2").y);
    expect(at(centers, "a1").y).toBeGreaterThan(at(centers, "A").y);
    expect(overlaps(centers)).toEqual([]);
  });
});

describe("network", () => {
  const graph = (): GraphData => ({
    view: { layout: "network" },
    nodes: ["a", "b", "c", "d", "e"].map((id) => ({ id })),
    edges: [
      { id: 1, from: "a", to: "b" },
      { id: 2, from: "b", to: "c" },
      { id: 3, from: "c", to: "a" },
      { id: 4, from: "d", to: "e" },
    ],
  });

  it("is deterministic for a seed, and different for another", () => {
    const one = [...run(graph()).centers];
    expect([...run(graph()).centers]).toEqual(one);
    const other = graph();
    other.view!.layout = { type: "network", seed: 7 };
    expect([...run(other).centers]).not.toEqual(one);
  });

  it("never overlaps boxes", () => {
    expect(overlaps(run(graph()).centers)).toEqual([]);
  });

  it("keeps stored positions fixed", () => {
    const data = graph();
    data.nodes[0].position = { x: 1000, y: 1000 };
    expect(at(run(data).centers, "a")).toEqual({ x: 1000, y: 1000 });
  });

  it("linked nodes end up closer than unlinked ones", () => {
    const { centers } = run(graph());
    const d = (p: Id, q: Id) => Math.hypot(at(centers, p).x - at(centers, q).x, at(centers, p).y - at(centers, q).y);
    expect(d("d", "e")).toBeLessThan(d("d", "a") + d("e", "a"));
  });

  it("pulls only along the layers it uses", () => {
    const layout = resolveLayout({ type: "network" }, {}, true);
    const items: Item[] = ["a", "b"].map((id) => ({ id, width: 50, height: 30, ax: 25, ay: 15, children: [] }));
    const linked = layoutNetwork(items, [["a", "b"]], layout).centers;
    const free = layoutNetwork(items, [], layout).centers;
    const dist = (c: Map<Id, Point>) => Math.hypot(at(c, "a").x - at(c, "b").x, at(c, "a").y - at(c, "b").y);
    expect(dist(linked)).toBeLessThan(dist(free));
  });
});

describe("manual", () => {
  it("places stored positions, and the rest in a grid beside them", () => {
    const data: GraphData = { view: { layout: "manual" }, nodes: [{ id: "a", position: { x: 0, y: 0 } }, { id: "b" }, { id: "c" }] };
    const { centers } = run(data);
    expect(at(centers, "a")).toEqual({ x: 0, y: 0 });
    expect(at(centers, "b").x).toBeGreaterThan(50);
    expect(overlaps(centers)).toEqual([]);
  });
});

describe("activity network", () => {
  // The tasks of a small project: 1 before 2 and 3, 3 before 4 and 5, 2, 4 and 5 before 6.
  const project = (layout: unknown = "activity_network", extra: Partial<GraphData> = {}): GraphData => ({
    view: { layout: layout as never },
    nodes: ["t1", "t2", "t3", "t4", "t5", "t6"].map((id) => ({ id })),
    edges: [
      ["t1", "t2"], ["t1", "t3"], ["t3", "t4"], ["t3", "t5"], ["t2", "t6"], ["t4", "t6"], ["t5", "t6"],
    ].map(([from, to], i) => ({ id: `e${i}`, from, to })),
    ...extra,
  });
  // 100 × 40 frames, level_gap 48 between columns, sibling_gap 16 between rows.
  const cell = (column: number, row: number) => ({ x: column * 148 + 50, y: row * 56 + 20 });

  it("columns by depth, rows from the sources: a chain stays on its row, branches open rows below", () => {
    const { centers } = run(project());
    expect(at(centers, "t1")).toEqual(cell(0, 0));
    expect(at(centers, "t2")).toEqual(cell(1, 0));
    expect(at(centers, "t3")).toEqual(cell(1, 1));
    expect(at(centers, "t4")).toEqual(cell(2, 1));
    expect(at(centers, "t5")).toEqual(cell(2, 2));
    // After its last predecessor, on the highest row of its predecessors.
    expect(at(centers, "t6")).toEqual(cell(3, 0));
  });

  it("a link across columns keeps a free corridor: a task in its way moves it to a row of its own, and later tasks go around it", () => {
    // t11 follows t2 (a child), so t2 -> t6 can't run along t2's row past t11: it drops to row 1,
    // which is kept free in t2's column too, so t3 (and t4, t5 after it) move down a row; t6 meets the corridor.
    const data = project();
    data.nodes.push({ id: "t11", parent: "t2" });
    const result = run(data);
    expect(at(result.centers, "t11")).toEqual(cell(2, 0));
    expect(at(result.centers, "t6")).toEqual(cell(3, 1));
    expect(at(result.centers, "t3")).toEqual(cell(1, 2));
    expect(at(result.centers, "t4")).toEqual(cell(2, 2));
    expect(at(result.centers, "t5")).toEqual(cell(2, 3));
    // The corridor, relative to t2's center: one row down.
    expect(result.activityLinks.get(JSON.stringify(["t2", "t6"]))).toEqual({ drop: 74, turn: -74, corridor: 56 });
    // Without t11 the corridor stays on t2's row.
    expect(run(project()).activityLinks.get(JSON.stringify(["t2", "t6"]))?.corridor).toBe(0);
    // A link to the next column: no corridor; it turns in the gap between them.
    expect(run(project()).activityLinks.get(JSON.stringify(["t1", "t3"]))).toEqual({ drop: 74, turn: -74 });
  });

  it("every node without predecessors starts a row in the first column", () => {
    const data = project();
    data.nodes.push({ id: "s1" }, { id: "s2" });
    data.edges!.push({ id: "x", from: "s2", to: "t6" });
    const { centers } = run(data);
    expect(at(centers, "s1")).toEqual(cell(0, 3));
    expect(at(centers, "s2")).toEqual(cell(0, 4));
  });

  it("ignores a link that closes a cycle, and links of layers that aren't shown", () => {
    const data = project();
    data.edges!.push({ id: "back", from: "t6", to: "t1" });
    expect(at(run(data).centers, "t6")).toEqual(cell(3, 0));
    const hidden = project(undefined, { link_layers: { links: { layouts: ["hierarchy"] } } });
    expect(at(run(hidden).centers, "t2")).toEqual(cell(0, 1));
  });

  it("rotates with direction, and parent links count when the tree layer is shown", () => {
    const { centers } = run(project({ type: "activity_network", direction: "down" }));
    expect(at(centers, "t3")).toEqual({ x: 1 * 116 + 50, y: 1 * 88 + 20 });
    const tree = run({ view: { layout: "activity_network" }, nodes: [{ id: "p" }, { id: "c", parent: "p" }] }).centers;
    expect(at(tree, "c")).toEqual(cell(1, 0));
  });

  it("centers a box in its cell, and adds user offsets", () => {
    const data = project();
    data.nodes[1].offset = { x: 5, y: 7 };
    const s = sizes(data);
    s.set("t4", size(160, 40));
    const { centers } = layoutGraph(parse(data), s);
    expect(at(centers, "t2")).toEqual({ x: 148 + 50 + 5, y: 20 + 7 });
    expect(at(centers, "t4")).toEqual({ x: 2 * 148 + 80, y: 56 + 20 });
    expect(at(centers, "t5")).toEqual({ x: 2 * 148 + 80, y: 2 * 56 + 20 });
    expect(at(centers, "t6")).toEqual({ x: 2 * 148 + 160 + 48 + 50, y: 20 });
  });

  it("defaults: direction right, orthogonal routing", () => {
    const layout = resolveLayout("activity_network", {}, true);
    expect(layout).toMatchObject({ type: "activity_network", direction: "right", routing: "orthogonal" });
  });
});
