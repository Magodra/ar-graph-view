import { describe, expect, it } from "vitest";
import { GraphError, GraphModel, addEdgeTo, addNodeTo, patchNode, patchView, removeNodeFrom, uniqueId } from "./model";
import { globalShapes } from "./shapes";
import type { GraphData } from "./types";

const ctx = { shapes: globalShapes };
const parse = (data: GraphData) => GraphModel.parse(data, ctx);
const ids = (data: GraphData) => data.nodes.map((n) => n.id);

const tree = (): GraphData => ({
  nodes: [
    { id: 1, text: "Root" },
    { id: 2, parent: 1, text: "A" },
    { id: 3, parent: 1, text: "B" },
    { id: 4, parent: 2, text: "A1" },
  ],
  edges: [{ id: "e", from: 4, to: 3 }],
});

describe("parse", () => {
  it("builds the tree", () => {
    const m = parse(tree());
    expect(m.children(null).map((n) => n.id)).toEqual([1]);
    expect(m.children(1).map((n) => n.id)).toEqual([2, 3]);
    expect(m.depth(4)).toBe(2);
    expect(m.isInSubtree(4, 1)).toBe(true);
    expect(m.isInSubtree(3, 2)).toBe(false);
    expect(m.descendants(1).map((n) => n.id)).toEqual([2, 4, 3]);
  });

  it("keeps custom attributes and serializes what it was given", () => {
    const data: GraphData = { view: { name: "X" }, nodes: [{ id: "a", text: "A", cost: 12, owner: { name: "Ana" } }] };
    expect(parse(data).toData()).toEqual(data);
  });

  it("collapsed nodes hide their descendants", () => {
    const data = tree();
    data.nodes[1].collapsed = true;
    const m = parse(data);
    expect(m.isVisible(4)).toBe(false);
    expect(m.isVisible(2)).toBe(true);
    expect(m.visibleAncestor(4)).toBe(2);
  });

  it.each([
    ["duplicate node id", { nodes: [{ id: 1 }, { id: 1 }] }, /Duplicate node id/],
    ["unknown parent", { nodes: [{ id: 1, parent: 9 }] }, /unknown parent/],
    ["cycle", { nodes: [{ id: 1, parent: 2 }, { id: 2, parent: 1 }] }, /cycle/],
    ["self edge", { nodes: [{ id: 1 }], edges: [{ id: "e", from: 1, to: 1 }] }, /same node/],
    ["unknown edge end", { nodes: [{ id: 1 }], edges: [{ id: "e", from: 1, to: 2 }] }, /unknown node/],
    ["duplicate edge id", { nodes: [{ id: 1 }, { id: 2 }], edges: [{ id: "e", from: 1, to: 2 }, { id: "e", from: 2, to: 1 }] }, /Duplicate edge/],
    ["unknown style", { nodes: [{ id: 1, style: "nope" }] }, /unknown style "nope"/],
    ["unknown template", { nodes: [{ id: 1, template: "nope" }] }, /unknown template/],
    ["unknown layout", { nodes: [{ id: 1, layout: "nope" }] }, /unknown layout "nope"/],
    ["unknown layout option", { view: { layout: { type: "hierarchy", spin: 1 } }, nodes: [] }, /unknown layout option "spin"/],
    ["unknown direction", { view: { layout: { direction: "sideways" } }, nodes: [] }, /direction/],
    ["bad offset", { nodes: [{ id: 1, offset: { x: 1 } }] }, /offset/],
    ["unknown arrange", { nodes: [{ id: 1, arrange: "zigzag" }] }, /arrange must be one of/],
    ["bad assistant", { nodes: [{ id: 1, assistant: "yes" }] }, /assistant/],
    ["bad anchor", { nodes: [{ id: 1 }, { id: 2 }], edges: [{ id: "e", from: 1, to: 2, source_anchor: { x: 2, y: 0 } }] }, /source_anchor/],
    ["zero anchor", { nodes: [{ id: 1 }, { id: 2, parent: 1, parent_edge: { target_anchor: { x: 0, y: 0 } } }] }, /target_anchor/],
    ["bad edge_handles", { view: { edge_handles: "yes" }, nodes: [] }, /edge_handles/],
    ["bad collapsed", { nodes: [{ id: 1, collapsed: "yes" }] }, /collapsed/],
    ["unknown label position", { nodes: [{ id: 1, labels: { middle: "x" } }] }, /label position "middle"/],
    ["unbalanced template", { templates: { t: "{{#a}}" }, nodes: [] }, /isn't closed/],
    ["unknown edge layer", { nodes: [{ id: 1 }, { id: 2 }], edges: [{ id: "e", from: 1, to: 2, layer: "x" }] }, /unknown layer "x"/],
    ["reserved tree layer", { nodes: [{ id: 1 }, { id: 2 }], edges: [{ id: "e", from: 1, to: 2, layer: "tree" }] }, /reserved/],
    ["bad layer layouts", { link_layers: { x: { layouts: ["radial"] } }, nodes: [] }, /unknown layout type/],
    ["unknown links layer", { view: { layout: { type: "network", links: ["x"] } }, nodes: [] }, /unknown layer "x"/],
    ["bad color", { nodes: [{ id: 1, style: { fill: 12 } }] }, /CSS color/],
    ["unknown view setting", { view: { colour: 1 }, nodes: [] }, /unknown setting/],
  ] as [string, unknown, RegExp][])("rejects %s", (_name, data, message) => {
    expect(() => parse(data as GraphData)).toThrow(message);
    try {
      parse(data as GraphData);
    } catch (error) {
      expect(error).toBeInstanceOf(GraphError);
      expect((error as GraphError).code).toBe("invalid");
    }
  });

  it("resolves layouts: presets, named layouts, strict defaults", () => {
    const m = parse({
      view: { layout: "org" },
      layouts: { team: { preset: "list", indent: 10 } },
      nodes: [{ id: 1, layout: "team" }, { id: 2, layout: { preset: "tree", strict: false } }],
    });
    expect(m.rootLayout).toMatchObject({ type: "hierarchy", children: "row", leaves: "column", strict: false });
    expect(m.nodeLayouts.get(1)).toMatchObject({ direction: "down", children: "column", indent: 10, strict: true });
    expect(m.nodeLayouts.get(2)!.strict).toBe(false);
  });

  it("has the tree and links layers, plus declared ones", () => {
    const m = parse({ link_layers: { deps: { text: "Dependencies", layouts: ["network"] } }, nodes: [] });
    expect([...m.layers.keys()]).toEqual(["tree", "links", "deps"]);
    expect(m.layers.get("deps")).toMatchObject({ text: "Dependencies", visible: true, layouts: ["network"] });
  });
});

describe("edit rules", () => {
  it("addNodeTo places the node among its siblings", () => {
    let d = addNodeTo(tree(), { id: 5 }, 1, 0);
    expect(parse(d).children(1).map((n) => n.id)).toEqual([5, 2, 3]);
    d = addNodeTo(tree(), { id: 6 }, 1);
    expect(parse(d).children(1).map((n) => n.id)).toEqual([2, 3, 6]);
    d = addNodeTo(tree(), { id: 7 }, 4);
    expect(parse(d).children(4).map((n) => n.id)).toEqual([7]);
    expect(() => addNodeTo(tree(), { id: 1 }, null)).toThrow(GraphError);
    expect(() => addNodeTo(tree(), { id: 8 }, 99)).toThrow(/Unknown parent/);
  });

  it("patchNode sets, clears and reparents; rejects cycles and id changes", () => {
    let d = patchNode(tree(), 2, { text: "AA", owner: "Lee" });
    expect(d.nodes.find((n) => n.id === 2)).toMatchObject({ text: "AA", owner: "Lee" });
    d = patchNode(d, 2, { owner: null });
    expect(d.nodes.find((n) => n.id === 2)).not.toHaveProperty("owner");
    d = patchNode(tree(), 3, { parent: 2, index: 0 });
    expect(parse(d).children(2).map((n) => n.id)).toEqual([3, 4]);
    d = patchNode(tree(), 2, { parent: null });
    expect(parse(d).children(null).map((n) => n.id)).toEqual([1, 2]);
    expect(() => patchNode(tree(), 1, { parent: 4 })).toThrow(/under itself/);
    expect(() => patchNode(tree(), 1, { id: 9 })).toThrow(/id can't change/);
    d = patchNode(tree(), 3, { index: 0 });
    expect(parse(d).children(1).map((n) => n.id)).toEqual([3, 2]);
  });

  it("removeNodeFrom removes a subtree, or lifts the children", () => {
    const removed = removeNodeFrom(tree(), 2);
    expect(removed.removed.map(Number).sort((a, b) => a - b)).toEqual([2, 4]);
    expect(removed.edges).toEqual(["e"]);
    expect(ids(removed.data)).toEqual([1, 3]);
    const lifted = removeNodeFrom(tree(), 2, "lift");
    expect(lifted.lifted).toEqual([4]);
    expect(parse(lifted.data).children(1).map((n) => n.id)).toEqual([4, 3]);
    expect(lifted.data.edges).toHaveLength(1);
  });

  it("addEdgeTo, patchView and uniqueId", () => {
    expect(() => addEdgeTo(tree(), { id: "e", from: 1, to: 2 })).toThrow(/in use/);
    const d = patchView(tree(), { name: "N", link_layers: { links: { visible: false } } });
    expect(d.view?.name).toBe("N");
    expect(d.link_layers?.links.visible).toBe(false);
    expect(uniqueId({ nodes: [{ id: "n1" }, { id: "n2" }] })).toBe("n3");
  });
});
