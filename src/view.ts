/**
 * GraphView: ties the model, rendering, layout, dragging, the viewport, the
 * built-in menu and the REST client together, and fires the events.
 *
 * Every change: new data from an edit rule in model.ts → parse (validates) →
 * render → event → (with `api_url`) queued save. A failed save rolls back to
 * the data before it.
 */
import { ApiError, RestClient } from "./api";
import { DRAG_THRESHOLD, DragController, isControlTarget, type ClickKind, type NodeDrag } from "./drag";
import { anchorPoint, anchorToward, bendOrigin, bentRoute, moveSegment, pullSegment, reduceBends, reduceCorners } from "./edges";
import { dragUnit, layoutGraph, type Block, type BlockTree, type GraphLayout } from "./layout/index";
import { Menu, type ControlsOptions, type MenuTexts, type NewNodeContext } from "./menu";
import {
  GraphError,
  GraphModel,
  addEdgeTo,
  addNodeTo,
  clone,
  patchEdge,
  patchNode,
  patchNodes,
  patchView,
  removeEdgeFrom,
  removeNodeFrom,
  type LinkLayer,
} from "./model";
import { attachTooltip } from "./tooltip";
import { Minimap } from "./minimap";
import { Renderer, buildTooltip, domMeasurer, type EdgeView, type GraphTemplates, type Measurer, type RenderContext } from "./render";
import { ShapeRegistry, globalShapes, type ShapeDefinition, type ShapeOptions } from "./shapes";
import { toSVG } from "./svg";
import type { Anchor, Arrangement, DropTarget, EdgeData, EdgePatchData, GraphData, Id, LayoutRef, NodeData, NodePatchData, Point, Rect, Routing, StyleProps, ViewSettingsData } from "./types";
import { ARRANGEMENTS, usesOffsets } from "./layout/options";
import { Viewport, type ViewportState } from "./viewport";

export interface GraphOptions {
  api_url?: string;
  fetch?: typeof fetch;
  /** The built-in menu, zoom buttons and layer list. */
  controls?: boolean | ControlsOptions;
  /** `scroll` (default): the wheel pans, Ctrl+wheel zooms; `zoom`: the wheel zooms. */
  wheel?: "scroll" | "zoom";
  /**
   * The key that, held while dragging a segment of an orthogonal edge, pulls a section of it out
   * into a three-sided detour instead of moving the whole segment. Default `shift`; `none` turns it off.
   */
  detour_key?: DetourKey;
  /** Data for nodes the built-in menu creates; null cancels, undefined gives the default node. */
  new_node?: (context: NewNodeContext) => NodeData | null | undefined | Promise<NodeData | null | undefined>;
  /** Menu texts, for translation. */
  texts?: Partial<MenuTexts>;
  /** For tests: replaces DOM measuring. */
  measurer?: Measurer;
}

/** Points of an edge closer than this to being in line (screen px) are joined while editing its route. */
const REDUCE_TOLERANCE = 6;

/** A modifier key (`detour_key`), or `none`. */
export type DetourKey = "shift" | "ctrl" | "alt" | "meta" | "none";
const DETOUR_KEYS: readonly DetourKey[] = ["shift", "ctrl", "alt", "meta", "none"];

/** Whether an event has the modifier held. */
const keyHeld = (key: DetourKey, e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean =>
  key === "shift" ? e.shiftKey : key === "ctrl" ? e.ctrlKey : key === "alt" ? e.altKey : key === "meta" ? e.metaKey : false;

export type SaveAction =
  | "update_view" | "set_layout" | "add_node" | "update_node" | "move_node" | "move_nodes" | "reparent_node" | "reorder_node"
  | "remove_node" | "collapse" | "set_node_draggable" | "add_edge" | "update_edge" | "remove_edge" | "set_layer_visible"
  | "reset_layout" | "freeze_layout";

export interface NodeMove {
  node_id: Id;
  offset?: Point;
  position?: Point;
}

export interface GraphEvents {
  node_added: { node_id: Id; node: NodeData; parent: Id | null; index: number };
  node_updated: { node_id: Id; node: NodeData; old_node: NodeData };
  node_moved: NodeMove & { node: NodeData };
  nodes_moved: { nodes: NodeMove[] };
  node_reparented: { node_id: Id; parent: Id | null; old_parent: Id | null; index: number };
  node_reordered: { node_id: Id; index: number; old_index: number };
  node_removed: { node_id: Id; node: NodeData; removed: Id[]; edges: Id[]; lifted: Id[] };
  node_collapsed: { node_id: Id };
  node_expanded: { node_id: Id };
  nodes_collapsed: { collapsed: Id[]; expanded: Id[] };
  node_draggable_changed: { node_id: Id; draggable: boolean };
  edge_added: { edge_id: Id; edge: EdgeData };
  edge_updated: { edge_id: Id; edge: EdgeData; old_edge: EdgeData };
  edge_removed: { edge_id: Id; edge: EdgeData };
  layer_changed: { layer: string; visible: boolean };
  view_updated: { view: ViewSettingsData; old_view: ViewSettingsData };
  /** `children`: the node's children arrangement (`arrange`) changed, not its own layout. */
  layout_changed: { node_id: Id | null; layout: LayoutRef | null; children?: boolean };
  layout_reset: { node_id: Id | null; nodes: Id[] };
  layout_frozen: { node_id: Id | null; nodes: Id[] };
  viewport_changed: ViewportState;
  dragging_started: { kind: "node" | "pan" | "edge_end" | "edge_segment"; node_id: Id | null };
  dragging_ended: { kind: "node" | "pan" | "edge_end" | "edge_segment"; node_id: Id | null; dropped: boolean };
  save_failed: { action: SaveAction; node_id?: Id; edge_id?: Id; error: unknown };
}

export type GraphEventName = keyof GraphHandlers;

export interface GraphHandlers {
  onNodeClick: (nodeId: Id, event: MouseEvent) => void;
  onNodeDblClick: (nodeId: Id, event: MouseEvent) => void;
  onEdgeClick: (edgeId: Id, event: MouseEvent) => void;
  onBackgroundClick: (point: Point, event: MouseEvent) => void;
  onNodeSelected: (nodeIds: Id[]) => void;
  onEdgeSelected: (edgeIds: Id[]) => void;
  /** A tree edge (the link from a node to its parent), by the child node's id. */
  onTreeEdgeClick: (childId: Id, event: MouseEvent) => void;
  onTreeEdgeSelected: (childIds: Id[]) => void;
}

/** A change queued behind one whose save failed. */
export class SaveCancelledError extends Error {
  constructor() {
    super("Cancelled: an earlier change failed to save");
    this.name = "SaveCancelledError";
  }
}

export interface LayerInfo extends LinkLayer {
  edges: number;
}

export interface NodeBox extends Rect {
  client: Rect;
}

/** An edge's style as drawn: the resolved style properties, with `routing` and `dash` always set. */
export type DrawnEdgeStyle = StyleProps & { routing: Routing; dash: string };

/** A node's shape as drawn: its name and the shape options in effect. */
export interface NodeShape {
  name: string;
  options: ShapeOptions;
}

type Request = (api: RestClient, viewId: Id, version: number | undefined) => Promise<{ version?: number; node?: NodeData; nodes?: NodeData[]; edge?: EdgeData }>;

/** An edge end: an extra edge (`id`) or a tree edge (`child`), which end, and the node it's on. */
interface EdgeEnd {
  id: Id | null;
  child?: Id;
  key: "source_anchor" | "target_anchor";
  node: Id;
}

/** The child node's id of a tree edge element (`data-tree`). */
const treeIdOf = (el: Element | null | undefined): Id | null => {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return null;
  const raw = el.dataset.tree;
  if (raw === undefined) return null;
  return el.dataset.treeType === "number" ? Number(raw) : raw;
};

const idOf = (el: Element | null | undefined): Id | null => {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return null;
  const raw = el.dataset.id;
  if (raw === undefined) return null;
  return el.dataset.idType === "number" ? Number(raw) : raw;
};

const ZOOM_STEP = 1.25;

export class GraphView {
  /** Shapes for every view. */
  static registerShape(name: string, definition: ShapeDefinition): void {
    globalShapes.register(name, definition);
  }
  static unregisterShape(name: string): boolean {
    return globalShapes.unregister(name);
  }

  readonly root: HTMLElement;
  templates: GraphTemplates = { bodies: {} };
  readonly shapes = new ShapeRegistry(globalShapes);
  readonly options: GraphOptions;
  private readonly renderer: Renderer;
  private readonly viewport: Viewport;
  private readonly drag: DragController;
  private readonly menu: Menu;
  private readonly api: RestClient | null;
  private readonly measurer: Measurer;
  private model: GraphModel | null = null;
  private layout: GraphLayout | null = null;
  private version: number | undefined;
  private selectedNodes: Id[] = [];
  private selectedEdges: Id[] = [];
  /** Selected tree edges, by child node id. They count as edges: selecting one clears the nodes. */
  private selectedTreeEdges: Id[] = [];
  private listeners = new Map<string, Set<(event: never) => void>>();
  private handlers = new Map<number, { name: GraphEventName; fn: (...args: never[]) => void }>();
  private nextHandler = 1;
  private needsRender = false;
  private fitPending = false;
  private autoHeight = false;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private generation = 0;
  private resizeObserver: ResizeObserver | null = null;
  private dropTarget: Id | null = null;
  private readonly cleanup: (() => void)[] = [];
  controls: ControlsOptions | null;

  constructor(container: string | HTMLElement, options: GraphOptions = {}) {
    const el = typeof container === "string" ? document.getElementById(container) : container;
    if (!el) throw new Error(`Graph view: no element ${typeof container === "string" ? container : "element"}`);
    this.root = el;
    this.options = options;
    this.measurer = options.measurer ?? domMeasurer;
    this.api = options.api_url ? new RestClient(options.api_url, options.fetch) : null;
    this.controls = normalizeControls(options.controls);
    this.renderer = new Renderer(el);
    this.root.tabIndex = this.root.tabIndex >= 0 ? this.root.tabIndex : 0;
    this.viewport = new Viewport(this.renderer.stage, this.renderer.viewport, (state) => {
      this.menu?.close();
      this.minimap?.update();
      this.emit("viewport_changed", state);
    });
    this.drag = new DragController(this.root, this.renderer.stage, {
      nodeAt: (target) => (target instanceof Element ? idOf(target.closest(".grv-node")) : null),
      edgeAt: (target) => (target instanceof Element ? idOf(target.closest(".grv-edge, .grv-edge-label")) : null),
      treeEdgeAt: (target) => (target instanceof Element ? treeIdOf(target.closest(".grv-edge--tree, .grv-edge-label")) : null),
      isControl: isControlTarget,
      beginNodeDrag: (id) => this.beginNodeDrag(id),
      panBy: (dx, dy) => this.viewport.panBy(dx, dy),
      click: (kind, id, event) => this.click(kind, id, event),
      draggingChanged: (dragging, kind, id, dropped) => {
        if (dragging) this.emit("dragging_started", { kind, node_id: id });
        else this.emit("dragging_ended", { kind, node_id: id, dropped });
      },
    });
    this.menu = new Menu(this);
    this.syncMinimap();
    this.listen(this.renderer.stage, "wheel", (e) => this.wheel(e), { passive: false });
    this.listen(this.renderer.stage, "click", (e) => this.controlClick(e));
    this.listen(this.renderer.stage, "pointerdown", (e) => this.handleDown(e));
    // Fonts that finish loading change text sizes.
    const fontsLoaded = () => {
      this.renderer.clearSizes();
      if (this.model) this.draw();
    };
    if (typeof document !== "undefined" && document.fonts && typeof document.fonts.addEventListener === "function") {
      document.fonts.addEventListener("loadingdone", fontsLoaded);
      this.cleanup.push(() => document.fonts.removeEventListener("loadingdone", fontsLoaded));
    }
    // The view's own tooltips, for items with data-tip (see `tooltip_content`).
    this.cleanup.push(attachTooltip(this.root, (el) => this.tooltipFor(el), () => this.isDragging() || this.menu.isLinking()));
    if (options.detour_key !== undefined) this.setDetourKey(options.detour_key);
    // Follow the detour key: on key presses anywhere, and on pointer moves over the view.
    const follow = (e: KeyboardEvent | PointerEvent) => this.showDetourKey(keyHeld(this.detourKey, e));
    const blur = () => this.showDetourKey(false);
    window.addEventListener("keydown", follow);
    window.addEventListener("keyup", follow);
    window.addEventListener("blur", blur);
    this.cleanup.push(() => {
      window.removeEventListener("keydown", follow);
      window.removeEventListener("keyup", follow);
      window.removeEventListener("blur", blur);
    });
    this.listen(this.renderer.stage, "pointermove", follow);
    this.listen(this.renderer.stage, "dblclick", (e) => {
      const segment = (e.target as Element | null)?.closest?.(".grv-segment-handle, .grv-bend-handle");
      if (segment) {
        // Double-click on a bend: that bend goes. On an orthogonal segment: routed automatically again.
        const edge = this.segmentInfo(segment);
        const bend = (segment as SVGElement).dataset.bend;
        if (edge && bend !== undefined) void this.removeBend(edge, Number(bend)).catch(() => {});
        else if (edge && (segment as SVGElement).dataset.segment !== undefined) void this.saveEdgeRoute(edge, { bends: null }).catch(() => {});
        return;
      }
      const handle = (e.target as Element | null)?.closest?.(".grv-edge-handle");
      if (handle) {
        // Double-click on a handle: that end faces the other end again.
        const end = this.handleInfo(handle);
        if (end) void this.saveAnchor(end, null).catch(() => {});
        return;
      }
      const id = idOf((e.target as Element | null)?.closest?.(".grv-node"));
      if (id !== null && !isControlTarget(e.target)) this.fire("onNodeDblClick", id, e);
    });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.needsRender) this.draw();
      });
      this.resizeObserver.observe(this.root);
    }
    void document.fonts?.ready.then(() => {
      if (this.model) this.draw();
    });
  }

  private listen<K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void {
    el.addEventListener(type, fn as EventListener, opts);
    this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opts));
  }

  // -- Loading and rendering ------------------------------------------------

  private parseModel(data: GraphData): GraphModel {
    return GraphModel.parse(data, { shapes: this.shapes, bodies: Object.keys(this.templates.bodies ?? {}) });
  }

  /** Loads data and renders it. Throws a `GraphError` on invalid data. */
  parse(data: GraphData): void {
    const model = this.parseModel(data);
    this.version = data.version;
    this.setModel(model, true);
  }

  async load(viewId: Id): Promise<void> {
    if (!this.api) throw new Error("load() needs the api_url option");
    const data = await this.api.getView(viewId);
    this.parse(data);
  }

  /** The current data. */
  serialize(): GraphData {
    if (!this.model) return { nodes: [] };
    const data = this.model.toData();
    if (this.version !== undefined) data.version = this.version;
    else delete data.version;
    return data;
  }

  private get data(): GraphData {
    if (!this.model) throw new GraphError("invalid", "No graph loaded: call parse() first");
    return this.model.data;
  }

  private setModel(model: GraphModel, fresh = false): void {
    this.model = model;
    if (fresh) this.fitPending = true;
    const z = model.data.view?.zoom;
    this.viewport.min = z?.min ?? 0.1;
    this.viewport.max = z?.max ?? 4;
    // Drop selected items that are gone.
    const nodes = this.selectedNodes.filter((id) => model.byId.has(id) && model.isVisible(id));
    const edges = this.selectedEdges.filter((id) => model.edgeById.has(id));
    const trees = this.selectedTreeEdges.filter((id) => model.byId.get(id)?.parent !== undefined && model.isVisible(id));
    const nodesChanged = nodes.length !== this.selectedNodes.length;
    const edgesChanged = edges.length !== this.selectedEdges.length;
    const treesChanged = trees.length !== this.selectedTreeEdges.length;
    this.selectedNodes = nodes;
    this.selectedEdges = edges;
    this.selectedTreeEdges = trees;
    if (model.data.view?.selection === false) this.selectedNodes = this.selectedEdges = this.selectedTreeEdges = [];
    this.draw();
    if (nodesChanged) this.fire("onNodeSelected", [...this.selectedNodes]);
    if (edgesChanged) this.fire("onEdgeSelected", [...this.selectedEdges]);
    if (treesChanged) this.fire("onTreeEdgeSelected", [...this.selectedTreeEdges]);
  }

  private ctx(): RenderContext {
    return {
      model: this.model!,
      shapes: this.shapes,
      templates: this.templates,
      measurer: this.measurer,
      selectedNodes: new Set(this.selectedNodes),
      selectedEdges: new Set(this.selectedEdges),
      selectedTreeEdges: new Set(this.selectedTreeEdges),
      collapsible: this.model!.data.view?.collapsible !== false,
      edgeHandles: this.model!.data.view?.edge_handles === true,
      menu: !!this.controls?.menu,
    };
  }

  /** Redraws, for example after changing templates. */
  render(): void {
    // Called by the host (after changing templates or CSS): measure everything again.
    this.renderer.clearSizes();
    this.draw();
  }

  /** Draws the view from its data: nodes (sizes from the cache where unchanged), layout, edges. */
  private draw(): void {
    const model = this.model;
    if (!model) return;
    const view = model.data.view ?? {};
    this.renderer.setTitle(view.name);
    this.sizeStage(view.height ?? 480);
    if (!this.measurer.ready(this.root)) {
      this.needsRender = true;
      return;
    }
    this.needsRender = false;
    const ctx = this.ctx();
    const visible = model.nodes.filter((n) => model.isVisible(n.id));
    const sizes = this.renderer.buildNodes(ctx, visible);
    this.layout = layoutGraph(model, sizes, view.labels_in_layout !== false);
    this.renderer.place(this.layout);
    this.renderer.drawEdges(ctx, this.layout);
    if (this.fitPending) {
      this.fitPending = false;
      if (view.fit !== false) this.fit();
      else this.viewport.set({ x: this.layout.bounds.x - 24, y: this.layout.bounds.y - 24, zoom: 1 }, false);
    } else {
      this.viewport.apply();
    }
    this.menu.refresh();
    this.minimap?.draw(this.layout, this.renderer.nodes, this.renderer.edges);
  }

  /** A container without a height gets `view.height` for the graph area. */
  private sizeStage(height: number): void {
    const stage = this.renderer.stage;
    if (!this.autoHeight && this.root.isConnected && this.root.clientHeight - this.renderer.title.offsetHeight < 20 && !this.root.style.height) {
      this.autoHeight = true;
    }
    if (this.autoHeight) stage.style.height = `${height}px`;
  }

  /** Lays the view out for its container's size (the graph itself doesn't depend on it). */
  resize(): void {
    if (this.needsRender) this.draw();
    else {
      this.viewport.apply();
      this.minimap?.update();
    }
  }

  destroy(): void {
    this.drag.destroy();
    this.endDrag?.stop();
    this.menu.destroy();
    this.minimap?.destroy();
    this.minimap = null;
    this.resizeObserver?.disconnect();
    for (const fn of this.cleanup) fn();
    this.root.replaceChildren();
    this.root.classList.remove("grv");
    this.listeners.clear();
    this.handlers.clear();
    this.model = null;
  }

  setControls(controls: boolean | ControlsOptions): void {
    this.controls = normalizeControls(controls);
    this.menu.rebuild();
    this.syncMinimap();
    this.draw();
  }

  /** The minimap (`controls.minimap`), if shown. */
  private minimap: Minimap | null = null;

  /** Adds or removes the minimap to match the controls. */
  private syncMinimap(): void {
    const on = !!this.controls?.minimap;
    if (on && !this.minimap) {
      this.minimap = new Minimap({
        stage: this.renderer.stage,
        visible: () => {
          const { x, y, zoom } = this.viewport.state;
          const { width, height } = this.viewport.size();
          return { x, y, width: width / zoom, height: height / zoom };
        },
        centerAt: (p) => this.viewport.center(p),
      });
    } else if (!on && this.minimap) {
      this.minimap.destroy();
      this.minimap = null;
    }
  }

  private detourKey: DetourKey = "shift";

  /** Sets the key that pulls a detour out of an orthogonal edge's segment (see `detour_key`). */
  setDetourKey(key: DetourKey): void {
    if (!DETOUR_KEYS.includes(key)) throw new GraphError("invalid", `Unknown detour key ${JSON.stringify(key)}; use ${DETOUR_KEYS.join(", ")}`);
    this.detourKey = key;
    this.showDetourKey(false);
  }

  getDetourKey(): DetourKey {
    return this.detourKey;
  }

  /** Marks the view while the detour key is held (`grv--detour`): segment handles then show as "add" dots. */
  private showDetourKey(held: boolean): void {
    this.root.classList.toggle("grv--detour", held && this.detourKey !== "none");
  }

  registerShape(name: string, definition: ShapeDefinition): void {
    this.shapes.register(name, definition);
    if (this.model) this.draw();
  }

  unregisterShape(name: string): boolean {
    return this.shapes.unregister(name);
  }

  getShapes(): string[] {
    return this.shapes.names();
  }

  // -- Events ---------------------------------------------------------------

  on<K extends keyof GraphEvents>(name: K, handler: (event: GraphEvents[K]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(handler);
    return () => set.delete(handler);
  }

  private emit<K extends keyof GraphEvents>(name: K, event: GraphEvents[K]): void {
    for (const fn of Array.from(this.listeners.get(name) ?? [])) {
      try {
        (fn as (e: GraphEvents[K]) => void)(event);
      } catch (error) {
        console.error(`Graph view: ${name} handler failed`, error);
      }
    }
  }

  attachEvent<K extends GraphEventName>(name: K, handler: GraphHandlers[K]): number {
    const id = this.nextHandler++;
    this.handlers.set(id, { name, fn: handler });
    return id;
  }

  detachEvent(eventId: number): boolean {
    return this.handlers.delete(eventId);
  }

  private fire<K extends GraphEventName>(name: K, ...args: Parameters<GraphHandlers[K]>): void {
    for (const { name: n, fn } of Array.from(this.handlers.values())) {
      if (n !== name) continue;
      try {
        (fn as unknown as (...a: Parameters<GraphHandlers[K]>) => void).apply(this, args);
      } catch (error) {
        console.error(`Graph view: ${name} handler failed`, error);
      }
    }
  }

  // -- Changes and saving ---------------------------------------------------

  private commit(action: SaveAction, ids: { node_id?: Id; edge_id?: Id }, build: () => GraphData, fire: () => void, request: Request | null): Promise<boolean> {
    let next: GraphModel;
    let before: GraphData;
    try {
      before = this.data;
      next = this.parseModel(build());
    } catch (error) {
      return Promise.reject(error instanceof GraphError ? error : new GraphError("invalid", (error as Error).message));
    }
    this.setModel(next);
    fire();
    if (!this.api || !request) return Promise.resolve(true);
    return this.enqueue(action, ids, before, request);
  }

  private enqueue(action: SaveAction, ids: { node_id?: Id; edge_id?: Id }, before: GraphData, request: Request): Promise<boolean> {
    this.pending++;
    const generation = this.generation;
    const api = this.api!;
    const run = this.queue.then(async () => {
      if (generation !== this.generation) {
        this.pending--;
        throw new SaveCancelledError();
      }
      const viewId = this.model?.data.view?.id;
      try {
        if (viewId === undefined) throw new GraphError("invalid", "view.id is needed to save to the REST API");
        const result = await request(api, viewId, this.version);
        this.pending--;
        if (typeof result?.version === "number") this.version = result.version;
        if (this.pending === 0) this.takeOver(result);
        return true;
      } catch (error) {
        this.pending--;
        this.generation++;
        if (error instanceof ApiError && error.status === 409 && error.body && typeof error.body === "object" && "nodes" in error.body) {
          try {
            this.parse(error.body as GraphData);
          } catch {
            this.restore(before);
          }
        } else {
          this.restore(before);
        }
        this.emit("save_failed", { action, ...ids, error });
        throw error;
      }
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private restore(data: GraphData): void {
    try {
      this.setModel(this.parseModel(data));
    } catch (error) {
      console.error("Graph view: rollback failed", error);
    }
  }

  /** Server copies of nodes and edges replace the local ones, when nothing else is waiting. */
  private takeOver(result: { node?: NodeData; nodes?: NodeData[]; edge?: EdgeData }): void {
    const nodes = [...(result.nodes ?? []), ...(result.node ? [result.node] : [])];
    if (!nodes.length && !result.edge) return;
    const data = clone(this.data);
    let changed = false;
    for (const node of nodes) {
      const i = data.nodes.findIndex((n) => n.id === node.id);
      if (i >= 0 && JSON.stringify(data.nodes[i]) !== JSON.stringify(node)) {
        data.nodes[i] = node;
        changed = true;
      }
    }
    if (result.edge && data.edges) {
      const i = data.edges.findIndex((e) => e.id === result.edge!.id);
      if (i >= 0 && JSON.stringify(data.edges[i]) !== JSON.stringify(result.edge)) {
        data.edges[i] = result.edge;
        changed = true;
      }
    }
    if (changed) this.restore(data);
  }

  /** Resolves when every change so far has been answered by the backend. */
  whenSaved(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  // -- Editing ----------------------------------------------------------------

  private siblingIndex(model: GraphModel, id: Id): number {
    const node = model.byId.get(id)!;
    return model.children(node.parent ?? null).findIndex((n) => n.id === id);
  }

  addNode(data: NodeData, options: { parent?: Id | null; index?: number } = {}): Promise<boolean> {
    const parent = options.parent === undefined ? (data?.parent ?? null) : options.parent;
    return this.commit(
      "add_node",
      { node_id: data?.id },
      () => addNodeTo(this.data, data, parent, options.index),
      () => {
        const node = this.model!.node(data.id);
        this.emit("node_added", { node_id: data.id, node: clone(node), parent, index: this.siblingIndex(this.model!, data.id) });
      },
      (api, viewId, version) => api.addNode(viewId, clone(this.model!.node(data.id)), options.index, version),
    );
  }

  updateNode(id: Id, patch: NodePatchData): Promise<boolean> {
    for (const key of ["parent", "layout", "arrange", "offset", "position", "collapsed", "index"]) {
      if (key in (patch ?? {})) return Promise.reject(new GraphError("invalid", `Change "${key}" with its own call (reparentNode, setLayout, moveNode, collapse)`));
    }
    return this.patchOne("update_node", id, patch, (old, node) => this.emit("node_updated", { node_id: id, node, old_node: old }));
  }

  /** A single node patch with its event, saved with `PATCH .../nodes/{id}`. Resolves false when nothing changes. */
  private patchOne(action: SaveAction, id: Id, patch: NodePatchData, fire: (old: NodeData, node: NodeData) => void): Promise<boolean> {
    let old: NodeData;
    try {
      old = clone(this.data.nodes.find((n) => n.id === id) ?? this.model!.node(id));
      const after = patchNode(this.data, id, patch);
      if (JSON.stringify(after) === JSON.stringify(this.data)) return Promise.resolve(false);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.commit(
      action,
      { node_id: id },
      () => patchNode(this.data, id, patch),
      () => fire(old, clone(this.model!.node(id))),
      (api, viewId, version) => api.patchNode(viewId, id, patch, version),
    );
  }

  moveNode(id: Id, move: { offset?: Point; position?: Point }): Promise<boolean> {
    return this.moveNodes([{ id, ...move }]);
  }

  moveNodes(moves: { id: Id; offset?: Point | null; position?: Point | null }[], frozen?: { block: Id | null; nodes: Id[] }): Promise<boolean> {
    const patches = moves.map(({ id, offset, position }) => {
      const patch: NodePatchData & { id: Id } = { id };
      if (offset !== undefined) patch.offset = offset;
      if (position !== undefined) patch.position = position;
      return patch;
    });
    const single = patches.length === 1 && !frozen?.nodes.length;
    return this.commit(
      single ? "move_node" : "move_nodes",
      single ? { node_id: patches[0].id } : {},
      () => patchNodes(this.data, patches),
      () => {
        if (frozen?.nodes.length) this.emit("layout_frozen", { node_id: frozen.block, nodes: frozen.nodes });
        const moved = moves.filter((m) => !frozen?.nodes.includes(m.id) || m.offset !== undefined);
        const list: NodeMove[] = moved.map((m) => {
          const node = this.model!.node(m.id);
          return { node_id: m.id, ...(node.offset ? { offset: node.offset } : {}), ...(node.position ? { position: node.position } : {}) };
        });
        if (list.length === 1) this.emit("node_moved", { ...list[0], node: clone(this.model!.node(list[0].node_id)) });
        else if (list.length) this.emit("nodes_moved", { nodes: list });
      },
      single
        ? (api, viewId, version) => api.patchNode(viewId, patches[0].id, (({ id: _id, ...rest }) => rest)(patches[0]), version)
        : (api, viewId, version) => api.patchNodes(viewId, patches, version),
    );
  }

  reparentNode(id: Id, parent: Id | null, index?: number): Promise<boolean> {
    let old: Id | null;
    try {
      old = this.model!.node(id).parent ?? null;
    } catch (error) {
      return Promise.reject(error);
    }
    const patch: NodePatchData = { parent: parent ?? null, offset: null, ...(index !== undefined ? { index } : {}) };
    return this.patchOne("reparent_node", id, patch, () =>
      this.emit("node_reparented", { node_id: id, parent: parent ?? null, old_parent: old, index: this.siblingIndex(this.model!, id) }),
    );
  }

  moveNodeInOrder(id: Id, index: number): Promise<boolean> {
    let oldIndex: number;
    try {
      this.model!.node(id);
      oldIndex = this.siblingIndex(this.model!, id);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.patchOne("reorder_node", id, { index }, () => this.emit("node_reordered", { node_id: id, index: this.siblingIndex(this.model!, id), old_index: oldIndex }));
  }

  removeNode(id: Id, options: { children?: "remove" | "lift" } = {}): Promise<boolean> {
    const mode = options.children ?? "remove";
    let result: ReturnType<typeof removeNodeFrom>;
    let node: NodeData;
    try {
      node = clone(this.model!.node(id));
      result = removeNodeFrom(this.data, id, mode);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.commit(
      "remove_node",
      { node_id: id },
      () => result.data,
      () => this.emit("node_removed", { node_id: id, node, removed: result.removed, edges: result.edges, lifted: result.lifted }),
      (api, viewId, version) => api.removeNode(viewId, id, mode, version),
    );
  }

  addEdge(edge: EdgeData): Promise<boolean> {
    return this.commit(
      "add_edge",
      { edge_id: edge?.id },
      () => addEdgeTo(this.data, edge),
      () => this.emit("edge_added", { edge_id: edge.id, edge: clone(this.model!.edge(edge.id)) }),
      (api, viewId, version) => api.addEdge(viewId, clone(this.model!.edge(edge.id)), version),
    );
  }

  updateEdge(id: Id, patch: EdgePatchData): Promise<boolean> {
    let old: EdgeData;
    try {
      old = clone(this.model!.edge(id));
      if (JSON.stringify(patchEdge(this.data, id, patch)) === JSON.stringify(this.data)) return Promise.resolve(false);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.commit(
      "update_edge",
      { edge_id: id },
      () => patchEdge(this.data, id, patch),
      () => this.emit("edge_updated", { edge_id: id, edge: clone(this.model!.edge(id)), old_edge: old }),
      (api, viewId, version) => api.patchEdge(viewId, id, patch, version),
    );
  }

  removeEdge(id: Id): Promise<boolean> {
    let old: EdgeData;
    try {
      old = clone(this.model!.edge(id));
    } catch (error) {
      return Promise.reject(error);
    }
    return this.commit(
      "remove_edge",
      { edge_id: id },
      () => removeEdgeFrom(this.data, id),
      () => this.emit("edge_removed", { edge_id: id, edge: old }),
      (api, viewId, version) => api.removeEdge(viewId, id, version),
    );
  }

  /** Sets the root layout, or a node's own layout (`null` removes it). */
  /**
   * Sets the root layout, or a node's own layout (a block over its descendants; `null` removes it).
   * With `{ children: true }`, sets only how the node's own children are arranged instead
   * (`layout` an arrangement such as "both", or `null` for the layout's), stored as its `arrange`.
   */
  setLayout(layout: LayoutRef | null, nodeId?: Id, options: { children?: boolean } = {}): Promise<boolean> {
    if (options.children) {
      if (nodeId === undefined) return Promise.reject(new GraphError("invalid", "setLayout with { children: true } needs a node id"));
      if (layout !== null && !ARRANGEMENTS.includes(layout as Arrangement)) {
        return Promise.reject(new GraphError("invalid", `A children layout must be one of ${ARRANGEMENTS.join(", ")} or null`));
      }
      return this.patchOne("set_layout", nodeId, { arrange: layout }, () => this.emit("layout_changed", { node_id: nodeId, layout, children: true }));
    }
    if (nodeId === undefined) {
      if (layout === null) return Promise.reject(new GraphError("invalid", "The root layout can't be removed"));
      return this.commit(
        "set_layout",
        {},
        () => patchView(this.data, { layout }),
        () => this.emit("layout_changed", { node_id: null, layout }),
        (api, viewId, version) => api.patchView(viewId, { layout }, version),
      );
    }
    return this.patchOne("set_layout", nodeId, { layout }, () => this.emit("layout_changed", { node_id: nodeId, layout }));
  }

  /** Clears the user's moves in a subtree (everywhere without an id). */
  resetLayout(nodeId?: Id): Promise<boolean> {
    const model = this.model;
    if (!model) return Promise.resolve(false);
    let scope: NodeData[];
    try {
      scope = nodeId === undefined ? model.nodes : [model.node(nodeId), ...model.descendants(nodeId)];
    } catch (error) {
      return Promise.reject(error);
    }
    const patches = scope
      .filter((n) => n.offset || n.position)
      .map((n) => ({ id: n.id, ...(n.offset ? { offset: null } : {}), ...(n.position ? { position: null } : {}) }));
    if (!patches.length) return Promise.resolve(false);
    return this.commit(
      "reset_layout",
      nodeId === undefined ? {} : { node_id: nodeId },
      () => patchNodes(this.data, patches),
      () => this.emit("layout_reset", { node_id: nodeId ?? null, nodes: patches.map((p) => p.id) }),
      (api, viewId, version) => api.patchNodes(viewId, patches, version),
    );
  }

  /** Stores the current position of every member of a network or manual block. */
  freezeLayout(nodeId?: Id): Promise<boolean> {
    const layout = this.layout;
    if (!layout) return Promise.resolve(false);
    const block = nodeId === undefined ? layout.tree.root : layout.tree.own.get(nodeId);
    if (!block) return Promise.reject(new GraphError("not_found", `Node ${JSON.stringify(nodeId)} doesn't start a block`));
    const moves = this.freezeMoves(block, new Set());
    if (!moves.length) return Promise.resolve(false);
    return this.moveNodes(moves, { block: block.root, nodes: moves.map((m) => m.id) });
  }

  private freezeMoves(block: Block, except: Set<Id>): { id: Id; position: Point }[] {
    if (usesOffsets(block.layout.type) || !this.layout) return [];
    const model = this.model!;
    return block.members
      .filter((id) => !except.has(id) && !model.byId.get(id)?.position)
      .map((id) => ({ id, position: roundPoint(this.layout!.local.get(id)!) }));
  }

  collapse(id: Id): Promise<boolean> {
    return this.patchOne("collapse", id, { collapsed: true }, () => this.emit("node_collapsed", { node_id: id }));
  }

  expand(id: Id): Promise<boolean> {
    return this.patchOne("collapse", id, { collapsed: null }, () => this.emit("node_expanded", { node_id: id }));
  }

  toggle(id: Id): Promise<boolean> {
    try {
      return this.model!.node(id).collapsed ? this.expand(id) : this.collapse(id);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  expandAll(): Promise<boolean> {
    return this.setCollapsed((n) => (n.collapsed ? false : undefined));
  }

  /** Shows depths 0 to `depth`: collapses the nodes at that depth that have children, and expands those above. */
  collapseToDepth(depth: number): Promise<boolean> {
    const model = this.model;
    if (!model) return Promise.resolve(false);
    return this.setCollapsed((n) => {
      if (!model.children(n.id).length) return undefined;
      const d = model.depth(n.id);
      if (d < depth) return n.collapsed ? false : undefined;
      if (d === depth) return n.collapsed ? undefined : true;
      return undefined;
    });
  }

  private setCollapsed(rule: (node: NodeData) => boolean | undefined): Promise<boolean> {
    const model = this.model;
    if (!model) return Promise.resolve(false);
    const patches: (NodePatchData & { id: Id })[] = [];
    const collapsed: Id[] = [];
    const expanded: Id[] = [];
    for (const node of model.nodes) {
      const value = rule(node);
      if (value === undefined) continue;
      patches.push({ id: node.id, collapsed: value ? true : null });
      (value ? collapsed : expanded).push(node.id);
    }
    if (!patches.length) return Promise.resolve(false);
    return this.commit(
      "collapse",
      {},
      () => patchNodes(this.data, patches),
      () => this.emit("nodes_collapsed", { collapsed, expanded }),
      (api, viewId, version) => api.patchNodes(viewId, patches, version),
    );
  }

  setNodeDraggable(id: Id, draggable: boolean): Promise<boolean> {
    return this.patchOne("set_node_draggable", id, { draggable: draggable ? null : false }, () => this.emit("node_draggable_changed", { node_id: id, draggable }));
  }

  setLayerVisible(layer: string, visible: boolean): Promise<boolean> {
    const current = this.model?.layers.get(layer);
    if (!current) return Promise.reject(new GraphError("not_found", `Unknown layer "${layer}"`));
    if (current.visible === visible) return Promise.resolve(false);
    const patch = { link_layers: { [layer]: { visible: visible ? null : false } } };
    return this.commit(
      "set_layer_visible",
      {},
      () => patchView(this.data, patch),
      () => this.emit("layer_changed", { layer, visible }),
      (api, viewId, version) => api.patchView(viewId, { link_layers: { [layer]: { visible } } }, version),
    );
  }

  getLayers(): LayerInfo[] {
    const model = this.model;
    if (!model) return [];
    return [...model.layers.values()].map((layer) => ({
      ...layer,
      edges: layer.name === "tree" ? model.nodes.filter((n) => n.parent !== undefined).length : model.edges.filter((e) => model.layerOf(e) === layer.name).length,
    }));
  }

  // -- Selection --------------------------------------------------------------

  private selectionOn(): boolean {
    return this.model?.data.view?.selection !== false;
  }

  select(id: Id, add = false): boolean {
    if (!this.selectionOn() || !this.model?.byId.has(id)) return false;
    const hadEdges = this.selectedEdges.length > 0;
    const hadTrees = this.selectedTreeEdges.length > 0;
    this.selectedEdges = [];
    this.selectedTreeEdges = [];
    this.selectedNodes = add ? [...this.selectedNodes.filter((n) => n !== id), id] : [id];
    this.selectionChanged(true, hadEdges, hadTrees);
    return true;
  }

  selectEdge(id: Id, add = false): boolean {
    if (!this.selectionOn() || !this.model?.edgeById.has(id)) return false;
    const hadNodes = this.selectedNodes.length > 0;
    const hadTrees = this.selectedTreeEdges.length > 0 && !add;
    this.selectedNodes = [];
    if (!add) this.selectedTreeEdges = [];
    this.selectedEdges = add ? [...this.selectedEdges.filter((e) => e !== id), id] : [id];
    this.selectionChanged(hadNodes, true, hadTrees);
    return true;
  }

  /** Selects the tree edge from a node to its parent (by the node's id). With `add`, keeps the other edges. */
  selectTreeEdge(childId: Id, add = false): boolean {
    const model = this.model;
    if (!this.selectionOn() || model?.byId.get(childId)?.parent === undefined || !model.isVisible(childId)) return false;
    const hadNodes = this.selectedNodes.length > 0;
    const hadEdges = this.selectedEdges.length > 0 && !add;
    this.selectedNodes = [];
    if (!add) this.selectedEdges = [];
    this.selectedTreeEdges = add ? [...this.selectedTreeEdges.filter((e) => e !== childId), childId] : [childId];
    this.selectionChanged(hadNodes, hadEdges, true);
    return true;
  }

  unselect(id: Id): boolean {
    if (!this.selectedNodes.includes(id)) return false;
    this.selectedNodes = this.selectedNodes.filter((n) => n !== id);
    this.selectionChanged(true, false);
    return true;
  }

  unselectEdge(id: Id): boolean {
    if (!this.selectedEdges.includes(id)) return false;
    this.selectedEdges = this.selectedEdges.filter((e) => e !== id);
    this.selectionChanged(false, true);
    return true;
  }

  unselectTreeEdge(childId: Id): boolean {
    if (!this.selectedTreeEdges.includes(childId)) return false;
    this.selectedTreeEdges = this.selectedTreeEdges.filter((e) => e !== childId);
    this.selectionChanged(false, false, true);
    return true;
  }

  clearSelection(): void {
    const nodes = this.selectedNodes.length > 0;
    const edges = this.selectedEdges.length > 0;
    const trees = this.selectedTreeEdges.length > 0;
    if (!nodes && !edges && !trees) return;
    this.selectedNodes = [];
    this.selectedEdges = [];
    this.selectedTreeEdges = [];
    this.selectionChanged(nodes, edges, trees);
  }

  getSelectedNodes(): Id[] {
    return [...this.selectedNodes];
  }

  getSelectedEdges(): Id[] {
    return [...this.selectedEdges];
  }

  /** The selected tree edges, by their child node's id. */
  getSelectedTreeEdges(): Id[] {
    return [...this.selectedTreeEdges];
  }

  private selectionChanged(nodes: boolean, edges: boolean, trees = false): void {
    const selNodes = new Set(this.selectedNodes);
    const selEdges = new Set(this.selectedEdges);
    const selTrees = new Set(this.selectedTreeEdges);
    for (const [id, view] of this.renderer.nodes) view.el.classList.toggle("grv-node--selected", selNodes.has(id));
    for (const e of this.renderer.edges) {
      const on = e.id !== null ? selEdges.has(e.id) : e.child !== undefined && selTrees.has(e.child);
      e.el.classList.toggle("grv-edge--selected", on);
      e.label?.classList.toggle("grv-edge-label--selected", on);
    }
    this.renderer.raiseSelected();
    this.renderer.drawHandles((e) => (e.id !== null ? selEdges.has(e.id) : e.child !== undefined && selTrees.has(e.child)), this.model?.data.view?.edge_handles === true);
    if (nodes) this.fire("onNodeSelected", [...this.selectedNodes]);
    if (edges) this.fire("onEdgeSelected", [...this.selectedEdges]);
    if (trees) this.fire("onTreeEdgeSelected", [...this.selectedTreeEdges]);
  }

  private click(kind: ClickKind, id: Id | null, event: PointerEvent): void {
    this.root.focus({ preventScroll: true });
    if (this.menu.handleClick(kind, id)) return;
    const multi = event.ctrlKey || event.metaKey;
    if (kind === "node" && id !== null) {
      if (this.selectionOn()) {
        if (multi) {
          if (this.selectedNodes.includes(id)) this.unselect(id);
          else this.select(id, true);
        } else if (this.selectedNodes.length === 1 && this.selectedNodes[0] === id) this.clearSelection();
        else this.select(id);
      }
      this.fire("onNodeClick", id, event);
    } else if (kind === "edge" && id !== null) {
      if (this.selectionOn()) {
        if (multi) {
          if (this.selectedEdges.includes(id)) this.unselectEdge(id);
          else this.selectEdge(id, true);
        } else if (this.selectedEdges.length === 1 && this.selectedTreeEdges.length === 0 && this.selectedEdges[0] === id) this.clearSelection();
        else this.selectEdge(id);
      }
      this.fire("onEdgeClick", id, event);
    } else if (kind === "tree_edge" && id !== null) {
      if (this.selectionOn()) {
        if (multi) {
          if (this.selectedTreeEdges.includes(id)) this.unselectTreeEdge(id);
          else this.selectTreeEdge(id, true);
        } else if (this.selectedTreeEdges.length === 1 && this.selectedEdges.length === 0 && this.selectedTreeEdges[0] === id) this.clearSelection();
        else this.selectTreeEdge(id);
      }
      this.fire("onTreeEdgeClick", id, event);
    } else if (kind === "background") {
      this.clearSelection();
      this.fire("onBackgroundClick", this.viewport.toGraph(event.clientX, event.clientY), event);
    }
  }

  private controlClick(e: MouseEvent): void {
    const button = (e.target as Element | null)?.closest?.("[data-action]");
    if (!(button instanceof HTMLElement) || !this.renderer.stage.contains(button)) return;
    const id = idOf(button.closest(".grv-node"));
    if (id === null) return;
    e.stopPropagation();
    if (button.dataset.action === "toggle") void this.toggle(id).catch((error: unknown) => console.error(error));
    else if (button.dataset.action === "node-menu") {
      const r = button.getBoundingClientRect();
      this.menu.open({ node_id: id }, { x: r.right, y: r.bottom });
    }
  }

  // -- Dragging ---------------------------------------------------------------

  /** Whether the user is dragging a node or panning right now. */
  isDragging(): boolean {
    return this.drag.isDragging() || this.endDrag !== null || this.segmentDrag !== null;
  }

  // -- Edge end handles -------------------------------------------------------

  /** The edge end being dragged by its handle. */
  private endDrag: { end: EdgeEnd; anchor: Anchor | null; moved: boolean; x: number; y: number; stop: () => void } | null = null;

  /** Which edge end a handle element is for, and the node it sits on. */
  private handleInfo(el: Element): EdgeEnd | null {
    if (!(el instanceof SVGElement)) return null;
    const which = el.dataset.end === "source" ? "source_anchor" : "target_anchor";
    const model = this.model;
    if (!model) return null;
    const id = idOf(el);
    if (id !== null) {
      const edge = model.edgeById.get(id);
      return edge ? { id, key: which, node: which === "source_anchor" ? edge.from : edge.to } : null;
    }
    const child = treeIdOf(el);
    const node = child === null ? undefined : model.byId.get(child);
    if (!node || node.parent === undefined) return null;
    return { id: null, child: node.id, key: which, node: which === "source_anchor" ? node.parent : node.id };
  }

  private handleDown(e: PointerEvent): void {
    const segment = (e.target as Element | null)?.closest?.(".grv-segment-handle, .grv-bend-handle");
    if (segment) {
      this.segmentDown(e, segment);
      return;
    }
    const handle = (e.target as Element | null)?.closest?.(".grv-edge-handle");
    if (!handle || e.button !== 0 || this.endDrag || !this.layout) return;
    const end = this.handleInfo(handle);
    if (!end) return;
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: PointerEvent) => {
      const drag = this.endDrag;
      if (!drag || !this.layout) return;
      if (!drag.moved) {
        if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < DRAG_THRESHOLD) return;
        drag.moved = true;
        this.emit("dragging_started", { kind: "edge_end", node_id: end.node });
      }
      const frame = this.renderer.frame(this.layout, end.node);
      if (!frame) return;
      drag.anchor = anchorToward(frame, this.viewport.toGraph(ev.clientX, ev.clientY));
      if (!drag.anchor) return;
      this.renderer.preview = { id: end.id, child: end.child, [end.key]: drag.anchor };
      this.renderer.drawEdges(this.ctx(), this.layout);
    };
    const finish = (save: boolean) => {
      const drag = this.endDrag;
      if (!drag) return;
      drag.stop();
      this.endDrag = null;
      this.renderer.preview = null;
      if (drag.moved) {
        if (save && drag.anchor) void this.saveAnchor(end, drag.anchor).catch(() => {});
        else if (this.layout) this.renderer.drawEdges(this.ctx(), this.layout);
        this.emit("dragging_ended", { kind: "edge_end", node_id: end.node, dropped: save && !!drag.anchor });
      }
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
    this.endDrag = {
      end,
      anchor: null,
      moved: false,
      x: e.clientX,
      y: e.clientY,
      stop: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        window.removeEventListener("keydown", key);
      },
    };
  }

  /** Stores where an edge end sits on its node (`null`: facing the other end again). */
  private saveAnchor(end: EdgeEnd, anchor: Anchor | null): Promise<boolean> {
    return this.saveEdgeRoute(end, { [end.key]: anchor });
  }

  /** Stores route fields (anchors, bends) of an extra edge, or of a tree edge in its child's `parent_edge`; `null` clears one. */
  private saveEdgeRoute(edge: { id: Id | null; child?: Id }, patch: Record<string, unknown>): Promise<boolean> {
    if (edge.id !== null) return this.updateEdge(edge.id, patch);
    const parentEdge: Record<string, unknown> = { ...this.model!.byId.get(edge.child!)?.parent_edge };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete parentEdge[key];
      else parentEdge[key] = value;
    }
    return this.updateNode(edge.child!, { parent_edge: Object.keys(parentEdge).length ? parentEdge : null });
  }

  /** The view's own tooltip for a node or edge element (`attachTooltip`). */
  private tooltipFor(el: Element): HTMLElement | null {
    const model = this.model;
    if (!model) return null;
    const id = idOf(el);
    if (id === null) return null;
    if (el.classList.contains("grv-node")) {
      const node = model.byId.get(id);
      return node ? buildTooltip(this, node, "node") : null;
    }
    const edge = model.edgeById.get(id);
    return edge ? buildTooltip(this, edge, "edge") : null;
  }

  /** The drawn edge a segment handle belongs to. */
  private segmentInfo(el: Element): EdgeView | null {
    const id = idOf(el);
    const child = id === null ? treeIdOf(el) : null;
    return this.renderer.edges.find((v) => (id !== null ? v.id === id : v.id === null && v.child === child)) ?? null;
  }

  /** The segment being dragged by its handle. */
  private segmentDrag: { stop: () => void } | null = null;

  /**
   * Drags a route handle of a selected edge. On an orthogonal edge, a segment's handle moves
   * that segment across (a vertical one sideways, a horizontal one up or down); the edge's corners
   * become its `bends`, and moving an end segment frees that end's anchor. On a straight or curved
   * edge, the dot in the middle of a piece adds a bend there and moves it; a bend's handle moves it.
   */
  private segmentDown(e: PointerEvent, el: Element): void {
    if (e.button !== 0 || this.segmentDrag || this.endDrag || !this.layout) return;
    const view = this.segmentInfo(el);
    if (!view) return;
    const data = (el as SVGElement).dataset;
    const startAt = this.viewport.toGraph(e.clientX, e.clientY);
    const r = (v: number) => Math.round(v * 10) / 10 || 0;
    // The bends for a pointer position, in graph coordinates; `movedSegment`: which segment of an orthogonal path moves.
    let bendsAt: (at: Point) => Point[];
    let movedSegment: number | null = null;
    const orthogonal = data.segment !== undefined;
    const freed: Record<string, null> = {};
    if (data.segment !== undefined) {
      const index = Number(data.segment);
      const points = view.path.points;
      if (view.path.kind !== "poly" || !Number.isInteger(index) || index < 0 || index + 1 >= points.length) return;
      const vertical = Math.abs(points[index].x - points[index + 1].x) < Math.abs(points[index].y - points[index + 1].y);
      // With the detour key held: pull a section of the segment out into a three-sided detour.
      const pull = keyHeld(this.detourKey, e);
      // Moving an end segment moves where that end leaves its node, so its anchor goes.
      if (!pull && index === 0) freed.source_anchor = null;
      if (!pull && index + 2 === points.length) freed.target_anchor = null;
      const change = pull ? pullSegment : moveSegment;
      // A detour's outer side is the segment that moves; it lies two segments further on.
      movedSegment = pull ? index + 2 : index;
      bendsAt = (at) => change(points, index, vertical ? at.x - startAt.x : at.y - startAt.y);
    } else {
      const bends = view.bends;
      const insert = data.insert !== undefined ? Number(data.insert) : null;
      const bend = data.bend !== undefined ? Number(data.bend) : null;
      if (insert !== null && !(Number.isInteger(insert) && insert >= 0 && insert <= bends.length)) return;
      if (bend !== null && !(Number.isInteger(bend) && bend >= 0 && bend < bends.length)) return;
      if (insert === null && bend === null) return;
      // Where the dragged point was at the press, so it doesn't jump to the pointer.
      const from = bend !== null ? bends[bend] : startAt;
      bendsAt = (at) => {
        const moved = { x: from.x + at.x - startAt.x, y: from.y + at.y - startAt.y };
        const list = [...bends];
        if (insert !== null) list.splice(insert, 0, moved);
        else list[bend!] = moved;
        return list;
      };
    }
    e.preventDefault();
    e.stopPropagation();
    const nodeId = view.id === null ? view.child! : view.from;
    let moved = false;
    // The edge's own anchors, less those the drag frees.
    const own = view.id !== null ? this.model?.edgeById.get(view.id) : this.model?.byId.get(view.child!)?.parent_edge;
    const sourceAnchor = "source_anchor" in freed ? undefined : own?.source_anchor;
    const targetAnchor = "target_anchor" in freed ? undefined : own?.target_anchor;
    let bends: Point[] | null = null;
    let computed = false;
    const compute = (ev: PointerEvent): boolean => {
      const layout = this.layout;
      const a = layout && this.renderer.frame(layout, view.from);
      const b = layout && this.renderer.frame(layout, view.to);
      if (!a || !b) return false;
      let list = bendsAt(this.viewport.toGraph(ev.clientX, ev.clientY));
      // Points in line go: a bend on the line between its neighbours, a step shorter than a few screen pixels.
      const tol = REDUCE_TOLERANCE / this.viewport.state.zoom;
      if (orthogonal) {
        const path = reduceCorners(bentRoute(a, b, list, sourceAnchor, targetAnchor).points, movedSegment, tol);
        list = path.slice(1, -1);
        // All in one line: one bend in its middle keeps it straight (no bends would route it automatically).
        if (list.length === 0) list = [{ x: (path[0].x + path[path.length - 1].x) / 2, y: (path[0].y + path[path.length - 1].y) / 2 }];
      } else {
        const start = sourceAnchor ? anchorPoint(a, sourceAnchor) : { x: a.x, y: a.y };
        const end = targetAnchor ? anchorPoint(b, targetAnchor) : { x: b.x, y: b.y };
        list = reduceBends(start, end, list, tol);
      }
      const origin = bendOrigin(a, b);
      bends = list.length ? list.map((p) => ({ x: r(p.x - origin.x), y: r(p.y - origin.y) })) : null;
      computed = true;
      return true;
    };
    const move = (ev: PointerEvent) => {
      if (!this.layout) return;
      if (!moved) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_THRESHOLD) return;
        moved = true;
        this.emit("dragging_started", { kind: "edge_segment", node_id: nodeId });
      }
      if (!compute(ev)) return;
      this.renderer.preview = { id: view.id, child: view.child, ...freed, bends };
      this.renderer.drawEdges(this.ctx(), this.layout);
    };
    const finish = (save: boolean) => {
      this.segmentDrag?.stop();
      this.segmentDrag = null;
      this.renderer.preview = null;
      if (!moved) return;
      if (save && computed) void this.saveEdgeRoute(view, { ...freed, bends }).catch(() => {});
      else if (this.layout) this.renderer.drawEdges(this.ctx(), this.layout);
      this.emit("dragging_ended", { kind: "edge_segment", node_id: nodeId, dropped: save && computed });
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
    this.segmentDrag = {
      stop: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        window.removeEventListener("keydown", key);
      },
    };
  }

  /** Removes one bend of a straight or curved edge (a double-click on its handle). */
  private removeBend(view: EdgeView, index: number): Promise<boolean> {
    const layout = this.layout;
    const a = layout && this.renderer.frame(layout, view.from);
    const b = layout && this.renderer.frame(layout, view.to);
    if (!a || !b) return Promise.resolve(false);
    const origin = bendOrigin(a, b);
    const r = (v: number) => Math.round(v * 10) / 10 || 0;
    const bends = view.bends.filter((_, i) => i !== index).map((p) => ({ x: r(p.x - origin.x), y: r(p.y - origin.y) }));
    return this.saveEdgeRoute(view, { bends: bends.length ? bends : null });
  }

  // -- View settings ------------------------------------------------------------

  /**
   * Changes view settings (`name`, `template`, `labels`, `node_style`, `edge_style`,
   * `labels_in_layout`, `collapsible`, `reparent`, `selection`, `fit`, `edge_handles`,
   * `node_defaults`, `height`, `zoom`); `null` clears one. The root layout and link layers have their own calls.
   * Fires `view_updated`.
   */
  updateView(patch: Partial<Record<keyof ViewSettingsData, unknown>>): Promise<boolean> {
    for (const key of ["id", "layout", "link_layers"]) {
      if (key in (patch ?? {})) return Promise.reject(new GraphError("invalid", `Change "${key}" with its own call (setLayout, setLayerVisible)`));
    }
    let old: ViewSettingsData;
    try {
      old = clone(this.data.view ?? {});
      if (JSON.stringify(patchView(this.data, patch)) === JSON.stringify(this.data)) return Promise.resolve(false);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.commit(
      "update_view",
      {},
      () => patchView(this.data, patch),
      () => this.emit("view_updated", { view: clone(this.data.view ?? {}), old_view: old }),
      (api, viewId, version) => api.patchView(viewId, patch, version),
    );
  }

  /** The nodes that move with a drag unit. */
  private affected(tree: BlockTree, unit: Id): Id[] {
    const model = this.model!;
    const owner = tree.owner.get(unit);
    const own = tree.own.get(unit);
    const out = [unit];
    for (const d of model.descendants(unit)) {
      if (!tree.owner.has(d.id)) continue;
      if (owner && usesOffsets(owner.layout.type)) out.push(d.id);
      else if (own && inside(tree.owner.get(d.id)!, own)) out.push(d.id);
    }
    return out;
  }

  private beginNodeDrag(id: Id): NodeDrag | null {
    const layout = this.layout;
    const model = this.model;
    if (!layout || !model || this.menu.isLinking()) return null;
    this.menu.close();
    const tree = layout.tree;
    const picked = this.selectedNodes.includes(id) && this.selectedNodes.length > 1 ? this.selectedNodes : [id];
    const units: Id[] = [];
    const moving = new Map<Id, Id>();
    // Outer units first, so a unit inside another's moving set is skipped.
    const candidates = [...new Set(picked.map((p) => dragUnit(tree, p)).filter((u): u is Id => u !== null))].sort((a, b) => model.depth(a) - model.depth(b));
    for (const unit of candidates) {
      if (moving.has(unit) || model.byId.get(unit)?.draggable === false) continue;
      units.push(unit);
      for (const a of this.affected(tree, unit)) moving.set(a, unit);
    }
    if (!units.length) return null;
    const zoom = this.viewport.state.zoom;
    const extra = new Map<Id, Point>();
    for (const a of moving.keys()) this.renderer.nodes.get(a)?.el.classList.add("grv-node--dragging");
    const reparent = units.length === 1 && model.data.view?.reparent === true && tree.owner.get(units[0])?.layout.type === "hierarchy";
    let delta = { x: 0, y: 0 };
    let hover: { id: Id | null; since: number; timer?: ReturnType<typeof setTimeout> } = { id: null, since: 0 };
    const ctx = this.ctx();
    const clearDrop = () => {
      if (hover.timer) clearTimeout(hover.timer);
      hover = { id: null, since: 0 };
      this.setDropTarget(null);
    };
    const end = () => {
      for (const a of moving.keys()) this.renderer.nodes.get(a)?.el.classList.remove("grv-node--dragging");
      clearDrop();
    };
    return {
      move: (dx, dy, client) => {
        delta = { x: dx / zoom, y: dy / zoom };
        for (const a of moving.keys()) extra.set(a, delta);
        this.renderer.place(layout, extra);
        this.renderer.drawEdges(ctx, layout, extra);
        if (!reparent) return;
        const under = document.elementFromPoint(client.x, client.y)?.closest(".grv-node");
        const target = under && this.root.contains(under) ? idOf(under) : null;
        const valid = target !== null && !model.isInSubtree(target, units[0]) && model.byId.get(units[0])?.parent !== target;
        if (!valid) {
          if (hover.id !== null) clearDrop();
          return;
        }
        if (hover.id !== target) {
          clearDrop();
          hover = { id: target, since: Date.now(), timer: setTimeout(() => this.setDropTarget(target), 400) };
        }
      },
      drop: () => {
        const target = this.dropTarget;
        end();
        if (target !== null) {
          void this.reparentNode(units[0], target).catch((error: unknown) => console.error(error));
          return;
        }
        const d = roundPoint(delta);
        if (!d.x && !d.y) return;
        const moves: { id: Id; offset?: Point; position?: Point }[] = [];
        const frozen: Id[] = [];
        let frozenBlock: Id | null = null;
        for (const unit of units) {
          const node = model.byId.get(unit)!;
          const owner = tree.owner.get(unit)!;
          if (usesOffsets(owner.layout.type)) {
            moves.push({ id: unit, offset: roundPoint({ x: (node.offset?.x ?? 0) + d.x, y: (node.offset?.y ?? 0) + d.y }) });
          } else {
            const local = layout.local.get(unit)!;
            moves.push({ id: unit, position: roundPoint({ x: local.x + d.x, y: local.y + d.y }) });
            if (owner.layout.type === "network" && owner.layout.freeze === "on_drag") {
              for (const m of this.freezeMoves(owner, new Set([...units, ...frozen]))) {
                moves.push(m);
                frozen.push(m.id);
                frozenBlock = owner.root;
              }
            }
          }
        }
        void this.moveNodes(moves, frozen.length ? { block: frozenBlock, nodes: frozen } : undefined).catch((error: unknown) => console.error(error));
      },
      cancel: () => {
        end();
        this.renderer.place(layout);
        this.renderer.drawEdges(ctx, layout);
      },
    };
  }

  private setDropTarget(id: Id | null): void {
    if (this.dropTarget !== null) this.renderer.nodes.get(this.dropTarget)?.el.classList.remove("grv-node--drop");
    this.dropTarget = id;
    if (id !== null) this.renderer.nodes.get(id)?.el.classList.add("grv-node--drop");
  }

  /** The drop target under a point (client coordinates), for drops from outside the view; null outside it. */
  targetAt(x: number, y: number): DropTarget | null {
    const r = this.root.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    let nodeId: Id | null = null;
    for (const el of document.elementsFromPoint?.(x, y) ?? []) {
      const node = el.closest(".grv-node");
      if (node && this.root.contains(node)) {
        nodeId = idOf(node);
        break;
      }
    }
    return { node_id: nodeId, position: roundPoint(this.viewport.toGraph(x, y)) };
  }

  /** Highlights a drop target's node (or removes the highlight). False if the node isn't shown. */
  highlightTarget(target: DropTarget | null): boolean {
    if (!target || target.node_id === null) {
      this.setDropTarget(null);
      return target !== null;
    }
    if (!this.renderer.nodes.has(target.node_id)) return false;
    this.setDropTarget(target.node_id);
    return true;
  }

  // -- Viewport ---------------------------------------------------------------

  private wheel(e: WheelEvent): void {
    if (this.drag.isDragging()) return;
    e.preventDefault();
    const zoom = this.options.wheel === "zoom" ? !e.shiftKey : e.ctrlKey || e.metaKey;
    if (zoom) this.viewport.zoomTo(this.viewport.state.zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)), { x: e.clientX, y: e.clientY });
    else this.viewport.panBy(-e.deltaX, -e.deltaY);
  }

  fit(padding = 24): void {
    if (this.layout) this.viewport.fit(this.layout.bounds, padding);
  }

  zoomTo(zoom: number, point?: Point): void {
    this.viewport.zoomTo(zoom, point ? this.viewport.toClient(point) : undefined);
  }

  zoomIn(): void {
    this.viewport.zoomTo(this.viewport.state.zoom * ZOOM_STEP);
  }

  zoomOut(): void {
    this.viewport.zoomTo(this.viewport.state.zoom / ZOOM_STEP);
  }

  centerOn(nodeId: Id): boolean {
    const c = this.layout?.centers.get(nodeId);
    if (!c) return false;
    this.viewport.center(c);
    return true;
  }

  getViewport(): ViewportState {
    return { ...this.viewport.state };
  }

  setViewport(state: Partial<ViewportState>): void {
    this.viewport.set(state);
  }

  /** The node's frame in graph coordinates, and in client coordinates. Null for an unknown or hidden node. */
  getNodeBox(id: Id): NodeBox | null {
    const c = this.layout?.centers.get(id);
    const view = this.renderer.nodes.get(id);
    if (!c || !view) return null;
    const box = { x: c.x - view.width / 2, y: c.y - view.height / 2, width: view.width, height: view.height };
    const tl = this.viewport.toClient(box);
    const z = this.viewport.state.zoom;
    return { ...box, client: { x: tl.x, y: tl.y, width: box.width * z, height: box.height * z } };
  }

  /** A copy of the node's data (data format), or null for an unknown id. */
  getNode(id: Id): NodeData | null {
    const node = this.model?.byId.get(id);
    return node ? structuredClone(node) : null;
  }

  /** A copy of the view settings (`view` in the data); empty before data is loaded. */
  getView(): ViewSettingsData {
    return structuredClone(this.model?.data.view ?? {});
  }

  /** A copy of an extra edge's data (data format), or null for an unknown id. */
  getEdge(id: Id): EdgeData | null {
    const edge = this.model?.edgeById.get(id);
    return edge ? structuredClone(edge) : null;
  }

  /**
   * How an extra edge is drawn: its resolved style (named, inline, layer and default styles
   * merged) with the `routing` and `dash` in effect. Null for an unknown or hidden edge.
   */
  getEdgeStyle(id: Id): DrawnEdgeStyle | null {
    return this.drawnStyle(this.renderer.edges.find((e) => e.id === id));
  }

  /** The same for the tree edge from a node to its parent, by the node's id. */
  getTreeEdgeStyle(childId: Id): DrawnEdgeStyle | null {
    return this.drawnStyle(this.renderer.edges.find((e) => e.id === null && e.child === childId));
  }

  private drawnStyle(edge: EdgeView | undefined): DrawnEdgeStyle | null {
    if (!edge) return null;
    const dash = typeof edge.style.dash === "string" ? edge.style.dash : "solid";
    return { ...structuredClone(edge.style), routing: edge.routing, dash };
  }

  /**
   * The shape the node is drawn with, from its style or from CSS (`--grv-shape`), and the
   * shape's options as used (defaults, style and `--grv-shape-*` merged). Null for an
   * unknown or hidden node.
   */
  getNodeShape(id: Id): NodeShape | null {
    const shape = this.renderer.nodes.get(id)?.shape;
    if (!shape) return null;
    const keys = new Set([...Object.keys(shape.definition.options ?? {}), "radius", "corner"]);
    const options: ShapeOptions = {};
    for (const [key, value] of Object.entries(shape.options)) if (keys.has(key) && value !== undefined) options[key] = value;
    return { name: shape.name, options };
  }

  /** Graph coordinates of a client point. */
  toGraph(clientX: number, clientY: number): Point {
    return this.viewport.toGraph(clientX, clientY);
  }

  // -- Menu -------------------------------------------------------------------

  openMenu(target: { node_id: Id } | { edge_id: Id } | "view", point?: Point): void {
    this.menu.open(target, point);
  }

  closeMenu(): void {
    this.menu.close();
  }

  startRename(nodeId: Id): void {
    this.menu.startRename(nodeId);
  }

  startLink(nodeId: Id, layer?: string): void {
    this.menu.startLink(nodeId, layer);
  }

  /** Internal, for the menu: the current model and layout. */
  get current(): { model: GraphModel | null; layout: GraphLayout | null; stage: HTMLElement; nodes: Renderer["nodes"]; edges: Renderer["edges"] } {
    return { model: this.model, layout: this.layout, stage: this.renderer.stage, nodes: this.renderer.nodes, edges: this.renderer.edges };
  }

  toSVG(): string {
    if (!this.layout) throw new Error("toSVG() needs a rendered, visible view");
    return toSVG(this.renderer, this.layout);
  }
}

function normalizeControls(controls: boolean | ControlsOptions | undefined): ControlsOptions | null {
  if (!controls) return null;
  if (controls === true) return { menu: true, zoom: true, layers: true, minimap: false };
  return { menu: controls.menu ?? true, zoom: controls.zoom ?? true, layers: controls.layers ?? true, minimap: controls.minimap ?? false };
}

/** Whether `block` is `ancestor` or nested in it. */
function inside(block: Block, ancestor: Block): boolean {
  let b: Block | null = block;
  while (b) {
    if (b === ancestor) return true;
    b = b.parent;
  }
  return false;
}

const roundPoint = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

