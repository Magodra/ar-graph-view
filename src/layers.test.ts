import { describe, expect, it } from "vitest";
import { buildBlocks } from "./layout/index";
import { blockLinks, commonBlock, layerShown, pullingLayers } from "./layers";
import { GraphModel } from "./model";
import { globalShapes } from "./shapes";
import type { GraphData } from "./types";

const wbs = (layout: unknown = "wbs"): GraphData => ({
  view: { layout: layout as never },
  link_layers: {
    tree: { layouts: ["hierarchy"] },
    deps: { text: "Dependencies" },
    flow: { layouts: ["network"] },
  },
  nodes: [{ id: "p" }, { id: "a", parent: "p" }, { id: "b", parent: "p" }, { id: "a1", parent: "a" }],
  edges: [
    { id: "d", from: "a1", to: "b", layer: "deps" },
    { id: "f", from: "a", to: "b", layer: "flow" },
  ],
});

const setup = (data: GraphData) => {
  const model = GraphModel.parse(data, { shapes: globalShapes });
  return { model, tree: buildBlocks(model) };
};

describe("link layers", () => {
  it("shows layers by the layout type of the deciding block", () => {
    const h = setup(wbs());
    expect(layerShown(h.model, "tree", h.tree.root)).toBe(true);
    expect(layerShown(h.model, "deps", h.tree.root)).toBe(true);
    expect(layerShown(h.model, "flow", h.tree.root)).toBe(false);
    const n = setup(wbs("network"));
    expect(layerShown(n.model, "tree", n.tree.root)).toBe(false);
    expect(layerShown(n.model, "flow", n.tree.root)).toBe(true);
  });

  it("hidden layers aren't shown, and don't pull unless named in links", () => {
    const data = wbs("network");
    data.link_layers!.deps.visible = false;
    const n = setup(data);
    expect(layerShown(n.model, "deps", n.tree.root)).toBe(false);
    expect([...pullingLayers(n.model, n.tree.root)].sort()).toEqual(["flow", "links"]);
    data.view!.layout = { type: "network", links: ["deps"] };
    const named = setup(data);
    expect([...pullingLayers(named.model, named.tree.root)]).toEqual(["deps"]);
    const items = new Set(named.tree.root.members);
    expect(blockLinks(named.model, named.tree, named.tree.root, items)).toEqual([["a1", "b"]]);
  });

  it("in a network, the pulling links come from the shown layers", () => {
    const n = setup(wbs("network"));
    const links = blockLinks(n.model, n.tree, n.tree.root, new Set(n.tree.root.members));
    expect(links).toEqual([["a1", "b"], ["a", "b"]]);
  });

  it("an edge between blocks is decided by their nearest common block", () => {
    const data: GraphData = {
      view: { layout: "network" },
      nodes: [{ id: "A", layout: "tree" }, { id: "a1", parent: "A" }, { id: "B" }],
      edges: [{ id: "e", from: "a1", to: "B" }],
    };
    const { model, tree } = setup(data);
    expect(commonBlock(tree, "a1", "B")).toBe(tree.root);
    expect(commonBlock(tree, "a1", "A")).toBe(tree.own.get("A"));
    // The cross-block edge pulls on the sub-block's root in the network.
    expect(blockLinks(model, tree, tree.root, new Set(tree.root.members))).toEqual([["A", "B"]]);
  });
});
