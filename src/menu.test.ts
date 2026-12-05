import { afterEach, describe, expect, it, vi } from "vitest";
import type { MenuItem, NewNodeContext } from "./menu";
import { click, makeView, nodeEl } from "./test-utils";
import type { GraphData, NodeData } from "./types";

const wbs = (): GraphData => ({
  view: { layout: "wbs" },
  link_layers: { deps: { text: "Dependencies" }, flow: { text: "Hand-offs", layouts: ["network"] } },
  nodes: [
    { id: "1", code: "1", text: "Project" },
    { id: "1.1", code: "1.1", parent: "1", text: "Design" },
    { id: "1.2", code: "1.2", parent: "1", text: "Build" },
    { id: "1.2.1", code: "1.2.1", parent: "1.2", text: "CMS" },
  ],
});

const items = (view: ReturnType<typeof makeView>, level = 0) =>
  [...view.root.querySelectorAll(".grv-popup")[level].querySelectorAll<HTMLButtonElement>(".grv-menu-item")].map((b) => b.dataset.item);

const choose = (view: ReturnType<typeof makeView>, id: string) => {
  const button = view.root.querySelector<HTMLButtonElement>(`.grv-popup [data-item="${id}"]`);
  if (!button) throw new Error(`No menu item ${id}`);
  button.click();
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("built-in menu", () => {
  it("draws the menu and zoom controls only with controls on", () => {
    const off = makeView();
    off.parse(wbs());
    expect(off.root.querySelector(".grv-menu")).toBeNull();
    expect(off.root.querySelector(".grv-node-menu-button")).toBeNull();
    const on = makeView({ controls: true });
    on.parse(wbs());
    expect(on.root.querySelector(".grv-menu")).not.toBeNull();
    expect(on.root.querySelectorAll(".grv-zoom .grv-button")).toHaveLength(3);
    expect(on.root.querySelectorAll(".grv-node-menu-button")).toHaveLength(4);
  });

  it("node menu items depend on the node", () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    view.openMenu({ node_id: "1.2.1" });
    expect(items(view)).toEqual(["add_child", "add_sibling_before", "add_sibling_after", "rename", "link", "delete"]);
    view.openMenu({ node_id: "1.2" });
    expect(items(view)).toContain("collapse");
  });

  it("the ⋯ button opens the node menu", () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    nodeEl(view, "1.1").querySelector<HTMLButtonElement>(".grv-node-menu-button")!.click();
    expect(items(view)[0]).toBe("add_child");
  });

  it("add child uses new_node, then opens the name editor; Enter saves", async () => {
    const contexts: NewNodeContext[] = [];
    const view = makeView({
      controls: true,
      new_node: (context) => {
        contexts.push(context);
        const code = `${String(context.parent?.code)}.${context.siblings.length + 1}`;
        return { id: code, code, text: "New package" };
      },
    });
    view.parse(wbs());
    const added = vi.fn();
    view.on("node_added", added);
    view.openMenu({ node_id: "1.2" });
    choose(view, "add_child");
    await flush();
    expect(contexts[0]).toMatchObject({ kind: "child", index: 1, parent: { id: "1.2" } });
    expect(added).toHaveBeenCalledWith(expect.objectContaining({ node_id: "1.2.2", parent: "1.2", index: 1 }));
    expect(view.getSelectedNodes()).toEqual(["1.2.2"]);
    const editor = view.root.querySelector<HTMLInputElement>(".grv-editor")!;
    expect(editor.value).toBe("New package");
    editor.value = "Templates";
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await flush();
    expect(view.serialize().nodes.find((n) => n.id === "1.2.2")?.text).toBe("Templates");
    expect(view.root.querySelector(".grv-editor")).toBeNull();
  });

  it("siblings go before or after; new_node returning null cancels; without new_node ids are n1, n2", async () => {
    let cancel = true;
    const view = makeView({ controls: true, new_node: () => (cancel ? null : undefined) });
    view.parse(wbs());
    view.openMenu({ node_id: "1.2" });
    choose(view, "add_sibling_before");
    await flush();
    expect(view.serialize().nodes).toHaveLength(4);
    cancel = false;
    view.openMenu({ node_id: "1.2" });
    choose(view, "add_sibling_before");
    await flush();
    const top = view.serialize().nodes.filter((n) => n.parent === "1").map((n) => n.id);
    expect(top).toEqual(["1.1", "n1", "1.2"]);
  });

  it("new nodes start with view.node_defaults; new_node's data and the menu's text go over them", async () => {
    const view = makeView({ controls: true });
    const d = wbs();
    d.view = { ...d.view, node_defaults: { owner: "Ana", cost: 0, text: "Unnamed" } };
    view.parse(d);
    view.openMenu({ node_id: "1.2" });
    choose(view, "add_child");
    await flush();
    expect(view.getNode("n1")).toEqual({ id: "n1", parent: "1.2", owner: "Ana", cost: 0, text: "New node" });
    // With new_node, its result goes over the defaults.
    const other = makeView({ controls: true, new_node: (c) => ({ id: "x", owner: String(c.parent?.id) }) });
    other.parse(d);
    other.openMenu({ node_id: "1.2" });
    choose(other, "add_child");
    await flush();
    expect(other.getNode("x")).toEqual({ id: "x", parent: "1.2", owner: "1.2", cost: 0, text: "Unnamed" });
    // Changed with updateView; id and parent can't be defaults.
    await view.updateView({ node_defaults: { owner: "Lee" } });
    expect(view.getView().node_defaults).toEqual({ owner: "Lee" });
    await expect(view.updateView({ node_defaults: { id: 1 } })).rejects.toThrow(/can't set "id"/);
  });

  it("Escape in the editor cancels", async () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    view.startRename("1.1");
    const editor = view.root.querySelector<HTMLInputElement>(".grv-editor")!;
    editor.value = "Other";
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(view.serialize().nodes[1].text).toBe("Design");
  });

  it("deleting a node with children asks", async () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    view.openMenu({ node_id: "1.2" });
    choose(view, "delete");
    expect(items(view)).toEqual(["delete_with_children", "keep_children", "cancel"]);
    choose(view, "keep_children");
    await flush();
    expect(view.serialize().nodes.map((n) => n.id)).toEqual(["1", "1.1", "1.2.1"]);
    expect(view.serialize().nodes[2].parent).toBe("1");
  });

  it("link: pick a layer, then click the target", async () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    view.openMenu({ node_id: "1.1" });
    choose(view, "link");
    // Shown in the hierarchy: links and deps (flow is network-only but still visible, so offered).
    expect(items(view, 1)).toEqual(["link:links", "link:deps", "link:flow"]);
    choose(view, "link:deps");
    expect(view.root.classList.contains("grv--linking")).toBe(true);
    click(nodeEl(view, "1.2"));
    await flush();
    expect(view.serialize().edges).toEqual([{ id: "e1", from: "1.1", to: "1.2", layer: "deps" }]);
    expect(view.root.classList.contains("grv--linking")).toBe(false);
  });

  it("node_menu changes the items; host items run their action", () => {
    const action = vi.fn();
    const view = makeView({ controls: true });
    view.templates.node_menu = (node: NodeData, list: MenuItem[]) => [
      ...list.filter((i) => i.id !== "delete" || node.parent !== undefined),
      { id: "details", text: "Details…", action },
    ];
    view.parse(wbs());
    view.openMenu({ node_id: "1" });
    expect(items(view)).not.toContain("delete");
    choose(view, "details");
    expect(action).toHaveBeenCalled();
    expect(view.root.querySelector(".grv-popup")).toBeNull();
  });

  it("view menu: layers checkboxes and layouts", async () => {
    const view = makeView({ controls: true });
    const d = wbs();
    d.edges = [{ id: "d", from: "1.1", to: "1.2", layer: "deps" }];
    view.parse(d);
    view.openMenu("view");
    expect(items(view)).toEqual(["add_node", "layout", "layers", "reset_layout", "fit"]);
    choose(view, "layers");
    expect(items(view, 1)).toEqual(["layers:tree", "layers:deps", "layers:flow"]);
    choose(view, "layers:deps");
    await flush();
    expect(view.getLayers().find((l) => l.name === "deps")?.visible).toBe(false);
    view.openMenu("view");
    choose(view, "layout");
    choose(view, "layout:network");
    await flush();
    expect(view.serialize().view?.layout).toBe("network");
  });

  it("edge menu: move to another layer", async () => {
    const view = makeView({ controls: true });
    const d = wbs();
    d.edges = [{ id: "d", from: "1.1", to: "1.2", layer: "deps" }];
    view.parse(d);
    view.openMenu({ edge_id: "d" });
    choose(view, "move_to_layer");
    choose(view, "layer:links");
    await flush();
    expect(view.serialize().edges![0]).toEqual({ id: "d", from: "1.1", to: "1.2" });
  });

  it("keyboard: Tab adds a child, F2 renames, arrows move the selection", async () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    view.select("1.2");
    const key = (k: string) => view.root.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    key("ArrowLeft");
    expect(view.getSelectedNodes()).toEqual(["1.1"]);
    key("ArrowUp");
    expect(view.getSelectedNodes()).toEqual(["1"]);
    key("ArrowDown");
    expect(view.getSelectedNodes()).toEqual(["1.1"]);
    key("Tab");
    await flush();
    expect(view.serialize().nodes.filter((n) => n.parent === "1.1")).toHaveLength(1);
    view.root.querySelector<HTMLInputElement>(".grv-editor")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    key("F2");
    expect(view.root.querySelector(".grv-editor")).not.toBeNull();
  });

  it("keyboard: editing keys follow the node menu", async () => {
    const view = makeView({ controls: true });
    view.templates.node_menu = (_node: NodeData, list: MenuItem[]) =>
      list.filter((i) => i.id !== "delete").map((i) => (i.id === "add_sibling_after" ? { ...i, disabled: true } : i));
    view.parse(wbs());
    view.select("1.1");
    const key = (k: string) => view.root.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    const count = view.serialize().nodes.length;
    key("Enter");
    key("Delete");
    await flush();
    expect(view.serialize().nodes).toHaveLength(count);
    expect(view.root.querySelector(".grv-popup")).toBeNull();
    key("Tab");
    await flush();
    expect(view.serialize().nodes).toHaveLength(count + 1);
  });

  it("right-click opens the menu for what's under the pointer", () => {
    const view = makeView({ controls: true });
    view.parse(wbs());
    nodeEl(view, "1.1").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    expect(items(view)[0]).toBe("add_child");
    view.root.querySelector(".grv-stage")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(items(view)[0]).toBe("add_node");
  });
});
