import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { GraphError } from "./model";
import { click, drag, makeView, measurer, nodeEl, pointer } from "./test-utils";
import type { GraphData } from "./types";
import { GraphView } from "./view";

const data = (): GraphData => ({
  view: { id: "v1", name: "Example", layout: "tree" },
  nodes: [
    { id: 1, text: "Root" },
    { id: 2, parent: 1, text: "Child A" },
    { id: 3, parent: 1, text: "Child B" },
    { id: 4, parent: 2, text: "Leaf" },
  ],
  edges: [{ id: "e1", from: 4, to: 3, text: "depends" }],
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("rendering", () => {
  it("draws nodes, tree edges, extra edges and the heading", () => {
    const view = makeView();
    view.parse(data());
    expect(view.root.querySelectorAll(".grv-node")).toHaveLength(4);
    expect(view.root.querySelectorAll(".grv-edge--tree")).toHaveLength(3);
    expect(view.root.querySelectorAll('.grv-edge[data-id="e1"]')).toHaveLength(1);
    expect(view.root.querySelector(".grv-title")?.textContent).toBe("Example");
    expect(view.root.querySelector(".grv-edge-label")?.textContent).toBe("depends");
    expect(nodeEl(view, 1).querySelector(".grv-body")?.textContent).toBe("Root");
  });

  it("fills body templates: strings from the data, functions, node_body", () => {
    const view = makeView();
    view.templates.bodies!.fn = (node) => `<i>${String(node.text)}!</i>`;
    view.parse({
      templates: { card: "<b>{{text}}</b>{{#owner}}<span>{{owner}}</span>{{/owner}}" },
      view: { template: "card" },
      nodes: [{ id: "a", text: "A<", owner: "Ana" }, { id: "b", text: "B", template: "fn" }],
    });
    expect(nodeEl(view, "a").querySelector(".grv-body")!.innerHTML).toBe("<b>A&lt;</b><span>Ana</span>");
    expect(nodeEl(view, "b").querySelector(".grv-body")!.innerHTML).toBe("<i>B!</i>");
    view.templates.node_body = (node) => (node.id === "a" ? "custom" : undefined);
    view.render();
    expect(nodeEl(view, "a").querySelector(".grv-body")!.textContent).toBe("custom");
    expect(nodeEl(view, "b").querySelector(".grv-body")!.textContent).toBe("B!");
  });

  it("draws labels outside the frame, from the view, styles and nodes", () => {
    const view = makeView();
    view.parse({
      view: { labels: { top_left: "#{{id}}", bottom_right: "{{score}}" } },
      styles: { nodes: { quiet: { labels: { bottom_right: null } } } },
      nodes: [{ id: "a", score: 87, labels: { top: "{{phase}}" }, phase: "QA" }, { id: "b", style: "quiet" }],
    });
    const a = nodeEl(view, "a");
    expect(a.querySelector(".grv-label--top-left")?.textContent).toBe("#a");
    expect(a.querySelector(".grv-label--bottom-right")?.textContent).toBe("87");
    expect(a.querySelector(".grv-label--top")?.textContent).toBe("QA");
    expect(nodeEl(view, "b").querySelector(".grv-label--bottom-right")).toBeNull();
  });

  it("sets style custom properties and the shape path", () => {
    const view = makeView();
    view.parse({ nodes: [{ id: "a", style: { shape: "diamond", fill: "red", width: 80, height: 40, class: "x" } }] });
    const el = nodeEl(view, "a") as HTMLElement;
    expect(el.style.getPropertyValue("--grv-node-fill")).toBe("red");
    expect(el.classList.contains("x")).toBe(true);
    expect(el.dataset.shape).toBe("diamond");
    expect(el.querySelector("path")?.getAttribute("d")).toBe("M 40 0 L 80 20 L 40 40 L 0 20 Z");
    expect(el.style.width).toBe("80px");
  });

  it("draws a registered shape", () => {
    const view = makeView();
    view.registerShape("tri", { polygon: (w, h) => [[w / 2, 0], [w, h], [0, h]] });
    view.parse({ nodes: [{ id: "a", style: { shape: "tri", width: 20, height: 10 } }] });
    expect(nodeEl(view, "a").querySelector("path")?.getAttribute("d")).toBe("M 10 0 L 20 10 L 0 10 Z");
    expect(() => new GraphView(document.createElement("div")).parse({ nodes: [{ id: "a", style: { shape: "tri" } }] })).toThrow(/unknown shape/);
  });

  it("reports a node's data and its shape as drawn", async () => {
    const view = makeView();
    view.registerShape("star", { polygon: (w, h) => [[w / 2, 0], [w, h], [0, h]], options: { points: 5, inner: 0.5 } });
    view.parse({
      styles: { nodes: { star: { shape: "star", width: 40 } } },
      nodes: [
        { id: "a", style: ["star", { points: 8 }], cost: 3 },
        { id: "b", style: { shape: "rounded", radius: 4 } },
        { id: "c", parent: "a" },
      ],
    });
    expect(view.getNode("a")).toEqual({ id: "a", style: ["star", { points: 8 }], cost: 3 });
    expect(view.getNode("x")).toBeNull();
    expect(view.getEdge("x")).toBeNull();
    view.getNode("a")!.cost = 9;
    expect(view.getNode("a")!.cost).toBe(3);
    expect(view.getNodeShape("a")).toEqual({ name: "star", options: { points: 8, inner: 0.5 } });
    expect(view.getNodeShape("b")).toEqual({ name: "rounded", options: { radius: 4 } });
    expect(view.getNodeShape("c")).toEqual({ name: "rect", options: {} });
    await view.updateNode("a", { style: ["star", { points: 6, inner: 0.7 }] });
    expect(view.getNodeShape("a")!.options).toEqual({ points: 6, inner: 0.7 });
    await view.collapse("a");
    expect(view.getNodeShape("c")).toBeNull();
  });

  it("setLayout with { children: true } arranges a node's own children", async () => {
    const view = makeView();
    view.parse(data());
    const changed = vi.fn();
    view.on("layout_changed", changed);
    expect(await view.setLayout("both", 1, { children: true })).toBe(true);
    expect(view.getNode(1)!.arrange).toBe("both");
    expect(view.getNode(1)!.layout).toBeUndefined();
    expect(changed).toHaveBeenCalledWith({ node_id: 1, layout: "both", children: true });
    expect(view.getNodeBox(2)!.y).toBe(view.getNodeBox(3)!.y);
    expect(view.getNodeBox(2)!.x).toBeLessThan(view.getNodeBox(1)!.x);
    expect(await view.setLayout("both", 1, { children: true })).toBe(false);
    await expect(view.setLayout("tree", 1, { children: true })).rejects.toThrow(/must be one of/);
    await expect(view.setLayout("row", undefined, { children: true })).rejects.toThrow(/needs a node id/);
    await expect(view.updateNode(1, { arrange: "row" })).rejects.toThrow(/own call/);
    await view.setLayout(null, 1, { children: true });
    expect("arrange" in view.getNode(1)!).toBe(false);
  });

  it("hides layers by layout type", () => {
    const view = makeView();
    const d = data();
    d.link_layers = { tree: { layouts: ["hierarchy"] }, flow: { layouts: ["network"] } };
    d.edges!.push({ id: "f", from: 2, to: 3, layer: "flow" });
    view.parse(d);
    expect(view.root.querySelectorAll(".grv-edge--tree")).toHaveLength(3);
    expect(view.root.querySelector('.grv-edge[data-id="f"]')).toBeNull();
    void view.setLayout("network");
    expect(view.root.querySelectorAll(".grv-edge--tree")).toHaveLength(0);
    expect(view.root.querySelector('.grv-edge[data-id="f"]')).not.toBeNull();
  });
});

describe("editing", () => {
  it("adds, updates and removes nodes with events", async () => {
    const view = makeView();
    view.parse(data());
    const events: string[] = [];
    view.on("node_added", (e) => events.push(`added ${String(e.node_id)} under ${String(e.parent)} at ${e.index}`));
    view.on("node_updated", (e) => events.push(`updated ${String(e.node.text)} was ${String(e.old_node.text)}`));
    view.on("node_removed", (e) => events.push(`removed ${e.removed.join(",")}`));
    await view.addNode({ id: 5, text: "New" }, { parent: 1, index: 0 });
    await view.updateNode(5, { text: "Renamed" });
    expect(await view.updateNode(5, { text: "Renamed" })).toBe(false);
    await view.removeNode(2);
    expect(events).toEqual(["added 5 under 1 at 0", "updated Renamed was New", "removed 2,4"]);
    expect(view.serialize().nodes.map((n) => n.id)).toEqual([1, 5, 3]);
    expect(view.serialize().edges).toEqual([]);
  });

  it("rejects invalid edits without changing anything", async () => {
    const view = makeView();
    view.parse(data());
    const before = view.serialize();
    await expect(view.addNode({ id: 1 })).rejects.toThrow(GraphError);
    await expect(view.updateNode(2, { style: "nope" })).rejects.toThrow(/unknown style/);
    await expect(view.updateNode(2, { parent: 3 })).rejects.toThrow(/reparentNode/);
    await expect(view.reparentNode(1, 4)).rejects.toThrow(/under itself/);
    await expect(view.addEdge({ id: "x", from: 1, to: 99 })).rejects.toThrow(/unknown node/);
    expect(view.serialize()).toEqual(before);
  });

  it("reparents and reorders", async () => {
    const view = makeView();
    view.parse(data());
    const reparented = vi.fn();
    view.on("node_reparented", reparented);
    await view.reparentNode(4, 3);
    expect(reparented).toHaveBeenCalledWith({ node_id: 4, parent: 3, old_parent: 2, index: 0 });
    await view.moveNodeInOrder(3, 0);
    expect(view.serialize().nodes.filter((n) => n.parent === 1).map((n) => n.id)).toEqual([3, 2]);
  });

  it("edges: add, update, remove", async () => {
    const view = makeView();
    view.parse(data());
    await view.addEdge({ id: "e2", from: 2, to: 3, layer: "links" });
    await view.updateEdge("e2", { text: "x" });
    expect(view.root.querySelectorAll(".grv-edge-label")).toHaveLength(2);
    await view.removeEdge("e2");
    expect(view.serialize().edges!.map((e) => e.id)).toEqual(["e1"]);
  });

  it("moves, resets and freezes", async () => {
    const view = makeView();
    view.parse(data());
    const moved = vi.fn();
    view.on("node_moved", moved);
    await view.moveNode(2, { offset: { x: 10, y: 5 } });
    expect(moved).toHaveBeenCalledWith(expect.objectContaining({ node_id: 2, offset: { x: 10, y: 5 } }));
    const box = view.getNodeBox(4)!;
    await view.resetLayout();
    expect(view.getNodeBox(4)!.x).toBe(box.x - 10);
    expect(view.serialize().nodes.some((n) => n.offset)).toBe(false);
    await view.setLayout("network");
    const frozen = vi.fn();
    view.on("layout_frozen", frozen);
    await view.freezeLayout();
    expect(frozen.mock.calls[0][0].nodes.map(Number).sort((a: number, b: number) => a - b)).toEqual([1, 2, 3, 4]);
    expect(view.serialize().nodes.every((n) => n.position)).toBe(true);
    expect(await view.freezeLayout()).toBe(false);
  });

  it("collapses and expands", async () => {
    const view = makeView();
    view.parse(data());
    await view.collapse(2);
    expect(nodeEl(view, 4)).toBeNull();
    expect(nodeEl(view, 2).querySelector(".grv-toggle")?.textContent).toBe("+1");
    // The edge from the hidden leaf now starts at its visible ancestor.
    expect(view.root.querySelector('.grv-edge[data-id="e1"]')?.classList.contains("grv-edge--collapsed")).toBe(true);
    await view.expand(2);
    expect(nodeEl(view, 4)).not.toBeNull();
    await view.collapseToDepth(0);
    expect(view.root.querySelectorAll(".grv-node")).toHaveLength(1);
    await view.expandAll();
    expect(view.root.querySelectorAll(".grv-node")).toHaveLength(4);
  });

  it("layers: visibility and counts", async () => {
    const view = makeView();
    view.parse(data());
    const changed = vi.fn();
    view.on("layer_changed", changed);
    expect(view.getLayers().map((l) => [l.name, l.edges])).toEqual([["tree", 3], ["links", 1]]);
    await view.setLayerVisible("links", false);
    expect(changed).toHaveBeenCalledWith({ layer: "links", visible: false });
    expect(view.root.querySelector('.grv-edge[data-id="e1"]')).toBeNull();
    expect(view.serialize().link_layers).toEqual({ links: { visible: false } });
    await expect(view.setLayerVisible("x", true)).rejects.toThrow(/Unknown layer/);
  });
});

describe("pointer", () => {
  it("clicks select nodes and edges", () => {
    const view = makeView();
    view.parse(data());
    const selected = vi.fn();
    const clicked = vi.fn();
    view.attachEvent("onNodeSelected", selected);
    view.attachEvent("onNodeClick", clicked);
    click(nodeEl(view, 2));
    expect(view.getSelectedNodes()).toEqual([2]);
    expect(clicked).toHaveBeenCalledWith(2, expect.anything());
    click(nodeEl(view, 3), { ctrlKey: true });
    expect(view.getSelectedNodes()).toEqual([2, 3]);
    click(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-hit')!);
    expect(view.getSelectedEdges()).toEqual(["e1"]);
    expect(view.getSelectedNodes()).toEqual([]);
    click(view.root.querySelector(".grv-stage")!);
    expect(view.getSelectedEdges()).toEqual([]);
    expect(selected).toHaveBeenLastCalledWith([]);
  });

  it("clicks select tree edges, by the child's id", async () => {
    const view = makeView();
    view.parse(data());
    const selected = vi.fn();
    const clicked = vi.fn();
    view.attachEvent("onTreeEdgeSelected", selected);
    view.attachEvent("onTreeEdgeClick", clicked);
    const treeHit = (child: number) => view.root.querySelector(`.grv-edge--tree[data-tree="${child}"] .grv-edge-hit`)!;
    click(nodeEl(view, 2));
    click(treeHit(4));
    expect(view.getSelectedTreeEdges()).toEqual([4]);
    expect(typeof view.getSelectedTreeEdges()[0]).toBe("number");
    expect(view.getSelectedNodes()).toEqual([]);
    expect(clicked).toHaveBeenCalledWith(4, expect.anything());
    expect(view.root.querySelector('.grv-edge--tree[data-tree="4"]')!.classList.contains("grv-edge--selected")).toBe(true);
    // Ctrl+Click adds edges of either kind; a plain click on an extra edge replaces.
    click(treeHit(3), { ctrlKey: true });
    click(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-hit')!, { ctrlKey: true });
    expect(view.getSelectedTreeEdges()).toEqual([4, 3]);
    expect(view.getSelectedEdges()).toEqual(["e1"]);
    click(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-hit')!);
    expect(view.getSelectedTreeEdges()).toEqual([]);
    expect(view.getEdge("e1")).toEqual({ id: "e1", from: 4, to: 3, text: "depends" });
    expect(selected).toHaveBeenLastCalledWith([]);
    // Re-rendering keeps the selection; a node's style change of its parent edge is just a node patch.
    expect(view.selectTreeEdge(4)).toBe(true);
    expect(view.selectTreeEdge(1)).toBe(false); // top level: no tree edge
    expect(view.getTreeEdgeStyle(4)).toMatchObject({ routing: "orthogonal", dash: "solid" });
    expect(view.getEdgeStyle("e1")).toMatchObject({ routing: "straight", dash: "solid" });
    expect(view.getTreeEdgeStyle(1)).toBeNull();
    await view.updateNode(4, { parent_edge: { style: { dash: "dashed", routing: "curved" } } });
    expect(view.getTreeEdgeStyle(4)).toMatchObject({ routing: "curved", dash: "dashed" });
    expect(view.getSelectedTreeEdges()).toEqual([4]);
    expect(view.root.querySelector('.grv-edge--tree[data-tree="4"]')!.classList.contains("grv-edge--selected")).toBe(true);
    // Hiding the child drops it.
    await view.collapse(2);
    expect(view.getSelectedTreeEdges()).toEqual([]);
    expect(selected).toHaveBeenLastCalledWith([]);
  });

  it("edge handles: shown on selected edges with view.edge_handles; dragging one stores an anchor", async () => {
    const view = makeView();
    view.parse(data());
    const handles = () => view.root.querySelectorAll(".grv-edge-handle");
    view.selectEdge("e1");
    expect(handles()).toHaveLength(0);
    const updated = vi.fn();
    view.on("view_updated", updated);
    await view.updateView({ edge_handles: true });
    expect(updated.mock.calls[0][0].view.edge_handles).toBe(true);
    expect("edge_handles" in updated.mock.calls[0][0].old_view).toBe(false);
    expect(handles()).toHaveLength(2);
    view.selectTreeEdge(4);
    expect(handles()).toHaveLength(2);
    expect((handles()[1] as SVGElement).dataset.tree).toBe("4");

    // Drag the tree edge's child end (node 4) to the right of the node: anchored on its right side.
    const box = view.getNodeBox(4)!;
    const target = handles()[1];
    pointer(target, "pointerdown", 0, 0);
    pointer(window, "pointermove", 3, 0);
    expect(view.isDragging()).toBe(true);
    const x = box.client.x + box.client.width * 2;
    const y = box.client.y + box.client.height / 2;
    pointer(window, "pointermove", x, y);
    pointer(window, "pointerup", x, y);
    expect(view.isDragging()).toBe(false);
    await view.whenSaved();
    expect(view.getNode(4)!.parent_edge).toEqual({ target_anchor: { x: 1, y: 0 } });
    expect(view.getSelectedTreeEdges()).toEqual([4]);

    // Escape cancels; a double-click on a handle removes the anchor.
    pointer(handles()[1], "pointerdown", 0, 0);
    pointer(window, "pointermove", 50, 50);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    pointer(window, "pointerup", 50, 50);
    expect(view.getNode(4)!.parent_edge).toEqual({ target_anchor: { x: 1, y: 0 } });
    handles()[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await view.whenSaved();
    expect(view.getNode(4)!.parent_edge).toBeUndefined();

    await expect(view.updateView({ layout: "network" })).rejects.toThrow(/own call/);
  });

  it("segment handles: dragging a segment of an orthogonal edge stores its bends", async () => {
    const view = makeView();
    const d = data();
    d.view!.edge_handles = true;
    d.edges![0].style = { routing: "orthogonal" };
    view.parse(d);
    const segments = () => [...view.root.querySelectorAll<SVGCircleElement>(".grv-segment-handle")];
    expect(segments()).toHaveLength(0);
    view.selectEdge("e1");
    expect(segments().length).toBeGreaterThan(0);
    // Leaf (4) is down-left of Child B (3): down out of Leaf, across, up into Child B. The middle segment moves freely.
    expect(segments()).toHaveLength(3);
    const handle = segments()[1];
    const vertical = handle.classList.contains("grv-segment-handle--vertical");
    const index = handle.dataset.segment;
    const before = Number(handle.getAttribute(vertical ? "cx" : "cy"));
    const zoom = view.getViewport().zoom;
    const events: string[] = [];
    view.on("dragging_started", (e) => events.push(`start ${e.kind}`));
    view.on("dragging_ended", (e) => events.push(`end ${e.kind} ${e.dropped}`));
    pointer(handle, "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 90);
    expect(view.isDragging()).toBe(true);
    pointer(window, "pointerup", 100, 90);
    await view.whenSaved();
    expect(events).toEqual(["start edge_segment", "end edge_segment true"]);
    expect(view.getEdge("e1")!.bends?.length).toBeGreaterThan(0);
    // Drawn where it was dropped.
    const after = segments().find((h) => h.dataset.segment === index)!;
    expect(Number(after.getAttribute(vertical ? "cx" : "cy"))).toBeCloseTo(before - 10 / zoom, 0);

    // An end segment slides along its node's side, but not past it.
    const first = segments()[0];
    const leaf = view.getNodeBox(4)!;
    pointer(first, "pointerdown", 100, 100);
    pointer(window, "pointermove", 100 + 200 * zoom, 100);
    pointer(window, "pointerup", 100 + 200 * zoom, 100);
    await view.whenSaved();
    const x = Number(segments()[0].getAttribute("cx"));
    expect(x).toBeGreaterThan(leaf.x + leaf.width / 2);
    expect(x).toBeLessThan(leaf.x + leaf.width);

    // Escape cancels; a double-click removes the bends.
    const bends = view.getEdge("e1")!.bends;
    pointer(segments()[0], "pointerdown", 0, 0);
    pointer(window, "pointermove", 50, 50);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    pointer(window, "pointerup", 50, 50);
    expect(view.getEdge("e1")!.bends).toEqual(bends);
    segments()[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toBeUndefined();
  });

  it("editing a route joins points brought in line: a bend moved onto the line goes", async () => {
    const view = makeView();
    const d = data();
    d.view!.edge_handles = true;
    d.edges![0].bends = [{ x: 0, y: 60 }];
    view.parse(d);
    view.selectEdge("e1");
    const zoom = view.getViewport().zoom;
    const bend = () => view.root.querySelector<SVGCircleElement>(".grv-bend-handle");
    // Drag the bend back onto the straight line between the node centers (bends are relative to their middle).
    pointer(bend()!, "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 100 - 30 * zoom);
    pointer(window, "pointermove", 100, 100 - 58 * zoom);
    pointer(window, "pointerup", 100, 100 - 58 * zoom);
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toBeUndefined();
    expect(bend()).toBeNull();
  });

  it("minimap: with controls.minimap, the graph small with the visible part outlined; follows pans; can be turned off", () => {
    const view = makeView({ controls: true });
    view.parse(data());
    expect(view.root.querySelector(".grv-minimap")).toBeNull();
    view.setControls({ minimap: true });
    const map = () => view.root.querySelector(".grv-minimap");
    expect(map()?.querySelectorAll(".grv-minimap-node")).toHaveLength(4);
    expect(map()?.querySelectorAll(".grv-minimap-edge")).toHaveLength(4);
    const frame = () => map()!.querySelector(".grv-minimap-view")!;
    const before = frame().getAttribute("x");
    view.setViewport({ x: 500, y: 0, zoom: 1 });
    expect(frame().getAttribute("x")).toBe("500");
    expect(frame().getAttribute("x")).not.toBe(before);
    // Left out of the SVG export, like the other controls.
    expect(view.toSVG()).not.toContain("grv-minimap");
    view.setControls(true);
    expect(map()).toBeNull();
  });

  it("measured sizes are cached: a change measures only the nodes it changed; render() measures all", async () => {
    const size = vi.fn((el: HTMLElement) => measurer.size(el));
    const view = makeView({ measurer: { ...measurer, size } });
    view.parse(data());
    expect(size).toHaveBeenCalledTimes(4); // four bodies, no labels
    size.mockClear();
    await view.updateNode(2, { text: "Child A, renamed" });
    expect(size).toHaveBeenCalledTimes(1);
    expect(view.getNodeBox(2)!.width).toBeGreaterThan(view.getNodeBox(3)!.width);
    size.mockClear();
    view.render();
    expect(size).toHaveBeenCalledTimes(4);
  });

  it("own tooltips: with tooltip_content or tooltip_class, items get data-tip and the view draws .grv-tooltip", () => {
    const view = makeView();
    const d = data();
    d.nodes[0].tooltip = "The root";
    d.edges![0].tooltip = "Waits for B";
    view.parse(d);
    // The browser's tooltip by default.
    expect((nodeEl(view, 1) as HTMLElement).title).toBe("The root");
    view.templates = {
      tooltip_content: (item, kind) => (kind === "node" && item.id === 2 ? `<b>${String(item.text)}</b>` : undefined),
      tooltip_class: (_item, kind) => `tip-${kind}`,
    };
    view.render();
    const node = nodeEl(view, 1) as HTMLElement;
    expect(node.title).toBe("");
    expect(node.dataset.tip).toBe("The root");
    const tip = () => view.root.querySelector<HTMLElement>(".grv-tooltip");
    // Text when the template gives undefined; HTML when it gives a string; classes from tooltip_class.
    pointer(node.querySelector(".grv-body")!, "pointermove", 10, 10);
    expect(tip()?.textContent).toBe("The root");
    expect(tip()?.classList.contains("tip-node")).toBe(true);
    pointer(nodeEl(view, 2).querySelector(".grv-body")!, "pointermove", 10, 10);
    expect(tip()?.innerHTML).toBe("<b>Child A</b>");
    // A node without text and no content: none. Edges too.
    pointer(nodeEl(view, 3).querySelector(".grv-body")!, "pointermove", 10, 10);
    expect(tip()).toBeNull();
    pointer(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-hit')!, "pointermove", 10, 10);
    expect(tip()?.textContent).toBe("Waits for B");
    expect(tip()?.classList.contains("tip-edge")).toBe(true);
    // Pressing hides it; leaving the view too.
    pointer(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-hit')!, "pointerdown", 10, 10);
    expect(tip()).toBeNull();
    view.destroy();
  });

  it("detour key: dragging a segment with it held pulls out a three-sided detour; the key is configurable", async () => {
    const view = makeView();
    const d = data();
    d.view!.edge_handles = true;
    d.edges![0].style = { routing: "orthogonal" };
    view.parse(d);
    view.selectEdge("e1");
    const segments = () => [...view.root.querySelectorAll<SVGCircleElement>(".grv-segment-handle")];
    const route = () => (view as unknown as { renderer: { edges: { id: unknown; path: { points: unknown[] } }[] } }).renderer.edges.find((e) => e.id === "e1")!.path.points;
    const corners = route().length;
    // Holding the key marks the view, so the dots show as "add" dots.
    expect(view.getDetourKey()).toBe("shift");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
    expect(view.root.classList.contains("grv--detour")).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    expect(view.root.classList.contains("grv--detour")).toBe(false);

    // Shift+drag the middle segment: four corners more, the edge's ends unchanged.
    const before = route();
    pointer(segments()[1], "pointerdown", 100, 100, { shiftKey: true });
    pointer(window, "pointermove", 100, 80, { shiftKey: true });
    pointer(window, "pointerup", 100, 80, { shiftKey: true });
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toHaveLength(6);
    expect(route()).toHaveLength(corners + 4);
    expect(route()[0]).toEqual(before[0]);
    expect(route()[route().length - 1]).toEqual(before[before.length - 1]);

    // Another key: Shift now moves the segment as usual, Alt pulls a detour; "none" turns it off.
    view.setDetourKey("alt");
    await view.updateEdge("e1", { bends: null });
    pointer(segments()[1], "pointerdown", 100, 100, { shiftKey: true });
    pointer(window, "pointermove", 100, 90, { shiftKey: true });
    pointer(window, "pointerup", 100, 90, { shiftKey: true });
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toHaveLength(2);
    view.setDetourKey("none");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true }));
    expect(view.root.classList.contains("grv--detour")).toBe(false);
    expect(() => view.setDetourKey("hyper" as never)).toThrow(/detour key/);
  });

  it("bends on straight and curved edges: drag the middle dot to add one, drag a bend to move it, double-click to remove it", async () => {
    const view = makeView();
    const d = data();
    d.view!.edge_handles = true;
    view.parse(d);
    view.selectEdge("e1");
    const adds = () => [...view.root.querySelectorAll<SVGCircleElement>(".grv-segment-handle--add")];
    const bendHandles = () => [...view.root.querySelectorAll<SVGCircleElement>(".grv-bend-handle")];
    // A straight edge: one dot to add a bend, no bends.
    expect(adds()).toHaveLength(1);
    expect(bendHandles()).toHaveLength(0);
    const zoom = view.getViewport().zoom;
    pointer(adds()[0], "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 100 + 150 * zoom);
    pointer(window, "pointerup", 100, 100 + 150 * zoom);
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toHaveLength(1);
    // Now two pieces (two dots) and one bend, drawn where it was dropped.
    expect(adds()).toHaveLength(2);
    expect(bendHandles()).toHaveLength(1);
    const y = Number(bendHandles()[0].getAttribute("cy"));

    // Add a second bend on the first piece: inserted before the first one.
    const first = view.getEdge("e1")!.bends![0];
    pointer(adds()[0], "pointerdown", 100, 100);
    pointer(window, "pointermove", 80, 100);
    pointer(window, "pointerup", 80, 100);
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toHaveLength(2);
    expect(view.getEdge("e1")!.bends![1]).toEqual(first);

    // Move a bend; curved edges use the same bends.
    pointer(bendHandles()[1], "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 100 + 20 * zoom);
    pointer(window, "pointerup", 100, 100 + 20 * zoom);
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends![1].y).toBeCloseTo(first.y + 20, 0);
    expect(Number(bendHandles()[1].getAttribute("cy"))).toBeCloseTo(y + 20, 0);
    await view.updateEdge("e1", { style: { routing: "curved" } });
    expect(bendHandles()).toHaveLength(2);
    expect(view.root.querySelector('.grv-edge[data-id="e1"] .grv-edge-line')!.getAttribute("d")).toMatch(/^M [\d.\- ]+ C/);

    // Double-click a bend: only that one goes.
    bendHandles()[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toHaveLength(1);
    bendHandles()[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await view.whenSaved();
    expect(view.getEdge("e1")!.bends).toBeUndefined();
  });

  it("segment handles on a tree edge store its bends in the child's parent_edge", async () => {
    const view = makeView();
    const d = data();
    d.view!.edge_handles = true;
    view.parse(d);
    view.selectTreeEdge(3);
    const handle = view.root.querySelector<SVGCircleElement>(".grv-segment-handle--horizontal")!;
    pointer(handle, "pointerdown", 100, 100);
    pointer(window, "pointermove", 100, 120);
    pointer(window, "pointerup", 100, 120);
    await view.whenSaved();
    expect(view.getNode(3)!.parent_edge?.bends?.length).toBe(2);
    expect(() => view.parse({ ...d, edges: [{ id: "x", from: 1, to: 2, bends: [{ x: 1 }] }] } as GraphData)).toThrow(/bends/);
  });

  it("dragging a node in a hierarchy stores an offset that carries its subtree", () => {
    const view = makeView();
    view.parse(data());
    const before = view.getNodeBox(4)!;
    const events: string[] = [];
    view.on("dragging_started", () => events.push("start"));
    view.on("node_moved", (e) => events.push(`moved ${JSON.stringify(e.offset)}`));
    view.on("dragging_ended", (e) => events.push(`end ${e.dropped}`));
    drag(nodeEl(view, 2), 40, 20);
    expect(events).toEqual(["start", 'moved {"x":40,"y":20}', "end true"]);
    expect(view.getNodeBox(4)!.x).toBe(before.x + 40);
  });

  it("dragging in a network freezes the others", () => {
    const view = makeView();
    const d = data();
    d.view!.layout = "network";
    view.parse(d);
    const frozen = vi.fn();
    view.on("layout_frozen", frozen);
    const boxes = [1, 3, 4].map((id) => view.getNodeBox(id)!);
    drag(nodeEl(view, 2), 30, 0);
    expect(frozen.mock.calls[0][0].nodes.map(Number).sort((a: number, b: number) => a - b)).toEqual([1, 3, 4]);
    expect([1, 3, 4].map((id) => view.getNodeBox(id)!.x)).toEqual(boxes.map((b) => b.x));
  });

  it("strict blocks drag as a whole; pinned nodes don't drag", () => {
    const view = makeView();
    view.parse({
      nodes: [{ id: "r" }, { id: "d", parent: "r", layout: "list" }, { id: "d1", parent: "d" }, { id: "p", parent: "r", draggable: false }],
    });
    const moved = vi.fn();
    view.on("node_moved", moved);
    drag(nodeEl(view, "d1"), 50, 0);
    expect(moved.mock.calls[0][0]).toMatchObject({ node_id: "d", offset: { x: 50, y: 0 } });
    drag(nodeEl(view, "p"), 50, 0);
    expect(moved).toHaveBeenCalledTimes(1);
  });

  it("Escape cancels a drag", () => {
    const view = makeView();
    view.parse(data());
    const moved = vi.fn();
    view.on("node_moved", moved);
    const el = nodeEl(view, 2);
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0, button: 0 }));
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, clientY: 0 }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: 50, clientY: 0 }));
    expect(moved).not.toHaveBeenCalled();
    expect(view.isDragging()).toBe(false);
  });
});

describe("REST", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("loads a view and saves changes with the version", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push([url instanceof Request ? url.url : url.toString(), init]);
      if (!init || init.method === "GET") return ok({ ...data(), version: 3 });
      return ok({ version: 4, node: { id: 5, parent: 1, text: "From server" } });
    });
    const view = makeView({ api_url: "https://x.test/api/", fetch: fetch as unknown as typeof globalThis.fetch });
    await view.load("v1");
    await view.addNode({ id: 5, text: "New" }, { parent: 1 });
    expect(calls[1][0]).toBe("https://x.test/api/views/v1/nodes");
    expect(JSON.parse(calls[1][1]!.body as string)).toEqual({ node: { id: 5, text: "New", parent: 1 }, version: 3 });
    expect(view.serialize().version).toBe(4);
    expect(view.serialize().nodes.find((n) => n.id === 5)?.text).toBe("From server");
  });

  it("rolls back a failed save, cancels the ones behind it, and fires save_failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail = true;
    const fetch = vi.fn(async () => (fail ? new Response("{}", { status: 500 }) : ok({ version: 2 })));
    const view = makeView({ api_url: "/api", fetch: fetch as unknown as typeof globalThis.fetch });
    view.parse(data());
    const failed = vi.fn();
    view.on("save_failed", failed);
    const first = view.updateNode(2, { text: "X" });
    const second = view.updateNode(3, { text: "Y" });
    expect(view.serialize().nodes[1].text).toBe("X");
    await expect(first).rejects.toBeInstanceOf(ApiError);
    await expect(second).rejects.toThrow(/Cancelled/);
    expect(view.serialize().nodes.map((n) => n.text)).toEqual(["Root", "Child A", "Child B", "Leaf"]);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ action: "update_node", node_id: 2 }));
    fail = false;
    await expect(view.updateNode(2, { text: "Z" })).resolves.toBe(true);
  });

  it("re-renders from the body of a 409", async () => {
    const server = { ...data(), version: 9, nodes: [{ id: 1, text: "Server root" }], edges: [] };
    const fetch = vi.fn(async () => new Response(JSON.stringify(server), { status: 409 }));
    const view = makeView({ api_url: "/api", fetch: fetch as unknown as typeof globalThis.fetch });
    view.parse(data());
    await expect(view.updateNode(2, { text: "X" })).rejects.toBeInstanceOf(ApiError);
    expect(view.serialize()).toMatchObject({ version: 9, nodes: [{ id: 1, text: "Server root" }] });
  });
});

describe("viewport", () => {
  it("zooms and pans", () => {
    const view = makeView();
    view.parse(data());
    const changed = vi.fn();
    view.on("viewport_changed", changed);
    view.setViewport({ x: 10, y: 20, zoom: 2 });
    expect(view.getViewport()).toEqual({ x: 10, y: 20, zoom: 2 });
    view.setViewport({ zoom: 100 });
    expect(view.getViewport().zoom).toBe(4);
    expect(changed).toHaveBeenCalled();
  });
});
