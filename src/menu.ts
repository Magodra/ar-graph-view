/**
 * The built-in menu: node, edge and view menus, inline editors, linking and
 * keyboard commands. Everything goes through public `GraphView` methods, so
 * it fires the usual events and is saved like any other change.
 */
import type { ClickKind } from "./drag";
import { DEFAULT_LAYER, TREE_LAYER, uniqueId } from "./model";
import { PRESETS, usesOffsets } from "./layout/options";
import type { EdgeData, Id, NodeData, Point, ViewSettingsData } from "./types";
import type { GraphView } from "./view";

export interface ControlsOptions {
  /** Node, edge and view menus, inline editing and keyboard commands. */
  menu?: boolean;
  /** Zoom in, zoom out and fit buttons. */
  zoom?: boolean;
  /** The layer list in the view menu. */
  layers?: boolean;
  /** A minimap in the bottom right corner: the whole graph small, the visible part outlined; press or drag in it to go there. Default `false`. */
  minimap?: boolean;
}

export interface MenuItem {
  id: string;
  text: string;
  disabled?: boolean;
  checked?: boolean;
  items?: MenuItem[];
  /** Runs when chosen. Built-in items have one; host items must. */
  action?: () => void;
}

export interface NewNodeContext {
  kind: "child" | "sibling" | "top";
  parent: NodeData | null;
  index: number;
  siblings: NodeData[];
  view: ViewSettingsData;
  /** For a top-level node in a network or manual layout: where the user asked for it (graph coordinates). */
  position?: Point;
}

export const DEFAULT_TEXTS = {
  menu: "Menu",
  add_child: "Add child",
  add_sibling_before: "Add sibling before",
  add_sibling_after: "Add sibling after",
  rename: "Rename",
  link: "Link to…",
  collapse: "Collapse",
  expand: "Expand",
  reset_position: "Reset position",
  delete: "Delete",
  delete_with_children: "Delete with its children",
  keep_children: "Delete, keep its children",
  cancel: "Cancel",
  edit_text: "Edit text",
  move_to_layer: "Move to layer",
  add_node: "Add node",
  layout: "Layout",
  layers: "Layers",
  reset_layout: "Reset layout",
  fit: "Fit",
  zoom_in: "Zoom in",
  zoom_out: "Zoom out",
  link_hint: "Click the node to link to. Escape cancels.",
  new_node: "New node",
};

export type MenuTexts = typeof DEFAULT_TEXTS;

const report = (error: unknown) => console.error("Graph view:", error);

export class Menu {
  private popups: HTMLElement[] = [];
  private bar: HTMLElement | null = null;
  private zoom: HTMLElement | null = null;
  private hint: HTMLElement | null = null;
  private editor: HTMLInputElement | null = null;
  private linking: { from: Id; layer: string } | null = null;
  private readonly texts: MenuTexts;
  private readonly cleanup: (() => void)[] = [];

  constructor(private readonly view: GraphView) {
    this.texts = { ...DEFAULT_TEXTS, ...view.options.texts };
    const stage = view.current.stage;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, capture = false) => {
      el.addEventListener(type, fn as EventListener, capture);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, capture));
    };
    on(stage, "contextmenu", (e) => this.contextMenu(e));
    on(view.root, "keydown", (e) => this.key(e));
    on(window, "pointerdown", (e) => {
      if (!this.popups.length) return;
      if (e.target instanceof Node && this.popups.some((p) => p.contains(e.target as Node))) return;
      this.close();
    }, true);
    this.rebuild();
  }

  private get on(): boolean {
    return !!this.view.controls?.menu;
  }

  /** Builds the ☰ button and the zoom buttons for the current `controls`. */
  rebuild(): void {
    this.close();
    this.bar?.remove();
    this.zoom?.remove();
    this.bar = this.zoom = null;
    const stage = this.view.current.stage;
    const controls = this.view.controls;
    if (controls?.menu || controls?.layers) {
      this.bar = el("div", "grv-menu grv-control");
      const button = this.button("☰", this.texts.menu, () => {
        const r = button.getBoundingClientRect();
        this.open("view", { x: r.left, y: r.bottom + 2 });
      });
      this.bar.append(button);
      stage.append(this.bar);
    }
    if (controls?.zoom) {
      this.zoom = el("div", "grv-zoom grv-control");
      this.zoom.append(
        this.button("+", this.texts.zoom_in, () => this.view.zoomIn()),
        this.button("−", this.texts.zoom_out, () => this.view.zoomOut()),
        this.button("⤢", this.texts.fit, () => this.view.fit()),
      );
      stage.append(this.zoom);
    }
  }

  /** After each render: keeps the controls on top. */
  refresh(): void {
    const stage = this.view.current.stage;
    for (const c of [this.bar, this.zoom, this.hint, ...this.popups]) if (c) stage.append(c);
  }

  private button(text: string, title: string, action: () => void): HTMLButtonElement {
    const b = el("button", "grv-button") as HTMLButtonElement;
    b.type = "button";
    b.textContent = text;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      action();
    });
    return b;
  }

  // -- Items ------------------------------------------------------------------

  private nodeItems(node: NodeData): MenuItem[] {
    const { model } = this.view.current;
    const t = this.texts;
    const children = model!.children(node.id).length;
    const moved = [node, ...model!.descendants(node.id)].some((n) => n.offset || n.position);
    const items: MenuItem[] = [
      { id: "add_child", text: t.add_child, action: () => void this.addNew("child", node) },
      { id: "add_sibling_before", text: t.add_sibling_before, action: () => void this.addNew("sibling_before", node) },
      { id: "add_sibling_after", text: t.add_sibling_after, action: () => void this.addNew("sibling_after", node) },
      { id: "rename", text: t.rename, action: () => this.startRename(node.id) },
    ];
    const layers = this.linkLayers();
    if (layers.length === 1) items.push({ id: "link", text: t.link, action: () => this.startLink(node.id, layers[0].name) });
    else if (layers.length > 1) {
      items.push({ id: "link", text: t.link, items: layers.map((l) => ({ id: `link:${l.name}`, text: l.text, action: () => this.startLink(node.id, l.name) })) });
    }
    if (children) {
      items.push(node.collapsed
        ? { id: "expand", text: t.expand, action: () => void this.view.expand(node.id).catch(report) }
        : { id: "collapse", text: t.collapse, action: () => void this.view.collapse(node.id).catch(report) });
    }
    if (moved) items.push({ id: "reset_position", text: t.reset_position, action: () => void this.view.resetLayout(node.id).catch(report) });
    items.push({ id: "delete", text: t.delete, action: () => this.remove(node.id) });
    const custom = this.view.templates.node_menu as ((node: NodeData, items: MenuItem[]) => MenuItem[]) | undefined;
    return custom ? (safe(() => custom(node, items)) ?? items) : items;
  }

  private edgeItems(edge: EdgeData): MenuItem[] {
    const t = this.texts;
    const current = edge.layer ?? DEFAULT_LAYER;
    const items: MenuItem[] = [{ id: "edit_text", text: t.edit_text, action: () => this.editEdge(edge.id) }];
    const layers = this.linkLayers(false);
    if (layers.length > 1) {
      items.push({
        id: "move_to_layer",
        text: t.move_to_layer,
        items: layers.map((l) => ({
          id: `layer:${l.name}`,
          text: l.text,
          checked: l.name === current,
          action: () => void this.view.updateEdge(edge.id, { layer: l.name === DEFAULT_LAYER ? null : l.name }).catch(report),
        })),
      });
    }
    items.push({ id: "delete", text: t.delete, action: () => void this.view.removeEdge(edge.id).catch(report) });
    const custom = this.view.templates.edge_menu as ((edge: EdgeData, items: MenuItem[]) => MenuItem[]) | undefined;
    return custom ? (safe(() => custom(edge, items)) ?? items) : items;
  }

  private viewItems(point?: Point): MenuItem[] {
    const { model } = this.view.current;
    const t = this.texts;
    const items: MenuItem[] = [];
    if (this.on) {
      items.push({ id: "add_node", text: t.add_node, action: () => void this.addNew("top", null, point) });
      const layout = model?.data.view?.layout ?? "tree";
      items.push({
        id: "layout",
        text: t.layout,
        items: Object.keys(PRESETS).map((name) => ({ id: `layout:${name}`, text: name, checked: layout === name, action: () => void this.view.setLayout(name).then(() => this.view.fit()).catch(report) })),
      });
    }
    if (this.view.controls?.layers) {
      const layers = this.view.getLayers().filter((l) => l.edges > 0 || l.name !== DEFAULT_LAYER);
      if (layers.length) {
        items.push({
          id: "layers",
          text: t.layers,
          items: layers.map((l) => ({ id: `layers:${l.name}`, text: l.text, checked: l.visible, action: () => void this.view.setLayerVisible(l.name, !l.visible).catch(report) })),
        });
      }
    }
    if (this.on) items.push({ id: "reset_layout", text: t.reset_layout, action: () => void this.view.resetLayout().catch(report) });
    items.push({ id: "fit", text: t.fit, action: () => this.view.fit() });
    const custom = this.view.templates.view_menu as ((items: MenuItem[]) => MenuItem[]) | undefined;
    return custom ? (safe(() => custom(items)) ?? items) : items;
  }

  /** Layers new links can go on: every layer but the parent links (visible ones, unless `all`). */
  private linkLayers(visibleOnly = true): { name: string; text: string }[] {
    return this.view.getLayers().filter((l) => l.name !== TREE_LAYER && (!visibleOnly || l.visible));
  }

  // -- Popups -----------------------------------------------------------------

  open(target: { node_id: Id } | { edge_id: Id } | "view", point?: Point): void {
    const { model } = this.view.current;
    if (!model) return;
    this.close();
    let items: MenuItem[];
    if (target === "view") items = this.viewItems(point ? this.view.toGraph(point.x, point.y) : undefined);
    else if ("node_id" in target) {
      const node = model.byId.get(target.node_id);
      if (!node || !this.on) return;
      items = this.nodeItems(node);
    } else {
      const edge = model.edgeById.get(target.edge_id);
      if (!edge || !this.on) return;
      items = this.edgeItems(edge);
    }
    if (!items.length) return;
    const at = point ?? centerOf(this.view.current.stage);
    this.show(items, at, 0);
  }

  private show(items: MenuItem[], at: Point, level: number): void {
    for (const p of this.popups.splice(level)) p.remove();
    const stage = this.view.current.stage;
    const popup = el("div", "grv-popup grv-control");
    popup.setAttribute("role", "menu");
    for (const item of items) {
      const b = el("button", "grv-menu-item") as HTMLButtonElement;
      b.type = "button";
      b.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemcheckbox");
      if (item.checked !== undefined) b.setAttribute("aria-checked", String(item.checked));
      b.dataset.item = item.id;
      b.disabled = !!item.disabled;
      const check = el("span", "grv-menu-check");
      check.textContent = item.checked ? "✓" : "";
      const label = el("span", "grv-menu-text");
      label.textContent = item.text;
      b.append(check, label);
      if (item.items) {
        const arrow = el("span", "grv-menu-arrow");
        arrow.textContent = "▸";
        b.append(arrow);
      }
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        if (item.items) {
          const r = b.getBoundingClientRect();
          this.show(item.items, { x: r.right, y: r.top }, level + 1);
          return;
        }
        this.close();
        if (item.action) safe(item.action);
      });
      popup.append(b);
    }
    stage.append(popup);
    const s = stage.getBoundingClientRect();
    let x = at.x - s.left;
    let y = at.y - s.top;
    const w = popup.offsetWidth;
    const h = popup.offsetHeight;
    if (x + w > s.width) x = Math.max(0, (level ? x - w - (this.popups[level - 1]?.offsetWidth ?? 0) : s.width - w) );
    if (y + h > s.height) y = Math.max(0, s.height - h);
    popup.style.left = `${x}px`;
    popup.style.top = `${y}px`;
    this.popups.push(popup);
    popup.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }

  close(): void {
    for (const p of this.popups) p.remove();
    this.popups = [];
  }

  private contextMenu(e: MouseEvent): void {
    if (!this.view.controls?.menu && !this.view.controls?.layers) return;
    const target = e.target as Element | null;
    if (target?.closest?.(".grv-popup, input, textarea")) return;
    e.preventDefault();
    const node = target?.closest?.(".grv-node");
    const edge = target?.closest?.(".grv-edge, .grv-edge-label");
    const point = { x: e.clientX, y: e.clientY };
    if (node instanceof HTMLElement) this.open({ node_id: dataId(node)! }, point);
    else if (edge instanceof HTMLElement || edge instanceof SVGElement) {
      const id = dataId(edge);
      if (id !== null) this.open({ edge_id: id }, point);
    } else this.open("view", point);
  }

  // -- Editing ----------------------------------------------------------------

  private async addNew(kind: "child" | "sibling_before" | "sibling_after" | "top", node: NodeData | null, position?: Point): Promise<void> {
    const view = this.view;
    const model = view.current.model;
    if (!model) return;
    const parent = kind === "child" ? node : kind === "top" || !node || node.parent === undefined ? null : model.byId.get(node.parent) ?? null;
    const siblings = model.children(parent?.id ?? null);
    let index = siblings.length;
    if (node && kind === "sibling_before") index = siblings.indexOf(node);
    if (node && kind === "sibling_after") index = siblings.indexOf(node) + 1;
    const rootType = model.rootLayout.type;
    const context: NewNodeContext = {
      kind: kind === "child" ? "child" : kind === "top" ? "top" : "sibling",
      parent: parent ? structuredClone(parent) : null,
      index,
      siblings: structuredClone(siblings),
      view: structuredClone(model.data.view ?? {}),
      ...(kind === "top" && position && !usesOffsets(rootType) ? { position } : {}),
    };
    try {
      const given = view.options.new_node ? await view.options.new_node(context) : undefined;
      if (given === null) return;
      // The view's node_defaults, then new_node's data (or the menu's text) over them.
      const defaults = structuredClone(model.data.view?.node_defaults ?? {});
      let data: NodeData = { ...defaults, ...(given ?? { id: uniqueId(model.data), text: this.texts.new_node }) };
      if (data.id === undefined || data.id === null) data = { ...data, id: uniqueId(view.current.model!.data) };
      if (context.position && !data.position) data = { ...data, position: context.position };
      if (parent?.collapsed) await view.expand(parent.id);
      await view.addNode(data, { parent: parent?.id ?? null, index });
      view.select(data.id);
      this.startRename(data.id);
    } catch (error) {
      report(error);
    }
  }

  /** Deletes a node; a node with children asks whether to keep them. */
  private remove(id: Id): void {
    const { model, nodes } = this.view.current;
    if (!model) return;
    if (!model.children(id).length) {
      void this.view.removeNode(id).catch(report);
      return;
    }
    const box = nodes.get(id)?.el.getBoundingClientRect();
    const t = this.texts;
    this.show(
      [
        { id: "delete_with_children", text: t.delete_with_children, action: () => void this.view.removeNode(id, { children: "remove" }).catch(report) },
        { id: "keep_children", text: t.keep_children, action: () => void this.view.removeNode(id, { children: "lift" }).catch(report) },
        { id: "cancel", text: t.cancel, action: () => undefined },
      ],
      box ? { x: box.left, y: box.bottom + 4 } : centerOf(this.view.current.stage),
      0,
    );
  }

  /** Opens an inline editor for a node's text. */
  startRename(nodeId: Id): void {
    const { model, nodes } = this.view.current;
    const node = model?.byId.get(nodeId);
    const box = nodes.get(nodeId)?.el.getBoundingClientRect();
    if (!node || !box) return;
    this.edit(box, node.text ?? "", (text) => void this.view.updateNode(nodeId, { text }).catch(report));
  }

  private editEdge(edgeId: Id): void {
    const { model, edges } = this.view.current;
    const edge = model?.edgeById.get(edgeId);
    const view = edges.find((e) => e.id === edgeId);
    if (!edge || !view) return;
    const r = (view.label ?? view.el).getBoundingClientRect();
    const box = { left: r.left + r.width / 2 - 80, top: r.top + r.height / 2 - 14, width: 160, height: 28 };
    this.edit(box, edge.text ?? "", (text) => void this.view.updateEdge(edgeId, { text: text || null }).catch(report), true);
  }

  private edit(box: { left: number; top: number; width: number; height: number }, value: string, commit: (text: string) => void, allowEmpty = false): void {
    this.close();
    this.editor?.remove();
    const stage = this.view.current.stage;
    const s = stage.getBoundingClientRect();
    const input = el("input", "grv-editor grv-control") as HTMLInputElement;
    input.value = value;
    Object.assign(input.style, {
      left: `${box.left - s.left}px`,
      top: `${box.top - s.top + Math.max(0, box.height / 2 - 14)}px`,
      width: `${Math.max(120, box.width)}px`,
    });
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      input.remove();
      if (this.editor === input) this.editor = null;
      this.view.root.focus({ preventScroll: true });
      if (save && text !== value && (text || allowEmpty)) commit(text);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    stage.append(input);
    this.editor = input;
    input.focus();
    input.select();
  }

  /** Starts linking: the next node clicked becomes the edge's target. */
  startLink(nodeId: Id, layer?: string): void {
    const layers = this.linkLayers();
    const name = layer ?? layers.find((l) => l.name === DEFAULT_LAYER)?.name ?? layers[0]?.name ?? DEFAULT_LAYER;
    this.close();
    this.linking = { from: nodeId, layer: name };
    this.view.root.classList.add("grv--linking");
    this.hint?.remove();
    this.hint = el("div", "grv-hint grv-control");
    this.hint.textContent = this.texts.link_hint;
    this.view.current.stage.append(this.hint);
  }

  isLinking(): boolean {
    return this.linking !== null;
  }

  private stopLink(): void {
    this.linking = null;
    this.view.root.classList.remove("grv--linking");
    this.hint?.remove();
    this.hint = null;
  }

  /** Clicks while linking: a node completes the link, anything else cancels. True when handled. */
  handleClick(kind: ClickKind, id: Id | null): boolean {
    const link = this.linking;
    if (!link) return false;
    this.stopLink();
    if (kind === "node" && id !== null && id !== link.from) {
      const model = this.view.current.model!;
      const edge: EdgeData = { id: uniqueId(model.data, "e"), from: link.from, to: id };
      if (link.layer !== DEFAULT_LAYER) edge.layer = link.layer;
      void this.view.addEdge(edge).catch(report);
    }
    return true;
  }

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return;
    if (e.key === "Escape") {
      if (this.popups.length) this.close();
      if (this.linking) this.stopLink();
      return;
    }
    if (!this.on || this.popups.length) return;
    const { model } = this.view.current;
    const selected = this.view.getSelectedNodes();
    if (!model || selected.length !== 1) return;
    const node = model.byId.get(selected[0]);
    if (!node) return;
    const siblings = model.children(node.parent ?? null);
    const at = siblings.indexOf(node);
    const go = (id: Id | undefined) => {
      if (id === undefined) return;
      this.view.select(id);
      this.view.centerOn(id);
    };
    // Editing keys follow the node menu: an item that node_menu removed or disabled has no key either.
    const allowed = (id: string) => {
      const item = this.nodeItems(node).find((i) => i.id === id);
      return !!item && !item.disabled;
    };
    const handled = (() => {
      switch (e.key) {
        case "Tab":
          if (allowed("add_child")) void this.addNew("child", node);
          return true;
        case "Enter":
          if (allowed("add_sibling_after")) void this.addNew("sibling_after", node);
          return true;
        case "F2":
          if (allowed("rename")) this.startRename(node.id);
          return true;
        case "Delete":
        case "Backspace":
          if (allowed("delete")) this.remove(node.id);
          return true;
        case "ArrowUp":
          go(node.parent);
          return true;
        case "ArrowDown":
          go(node.collapsed ? undefined : model.children(node.id)[0]?.id);
          return true;
        case "ArrowLeft":
          go(siblings[at - 1]?.id);
          return true;
        case "ArrowRight":
          go(siblings[at + 1]?.id);
          return true;
        default:
          return false;
      }
    })();
    if (handled) e.preventDefault();
  }

  destroy(): void {
    this.close();
    this.stopLink();
    this.editor?.remove();
    for (const fn of this.cleanup) fn();
  }
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

function centerOf(stage: HTMLElement): Point {
  const r = stage.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function dataId(el: Element): Id | null {
  const host = el as HTMLElement;
  const raw = host.dataset?.id;
  if (raw === undefined) return null;
  return host.dataset.idType === "number" ? Number(raw) : raw;
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    report(error);
    return undefined;
  }
}
