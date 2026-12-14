/**
 * DOM rendering: node elements (frame, body, labels), measuring, placing,
 * and edges. The view calls `buildNodes` (write the DOM, then measure),
 * then the layout, then `place` and `drawEdges`.
 */
import { activityPorts, activityRoute, spreadLanes, type Ports, type LaneEdge, anchoredRoute, bendOrigin, bentRoute, isOrthogonal, boundaryPoint, arrowInset, arrowPath, arrowSize, endOf, midpoint, reverse, route, routePath, shortenEnd, treeRoute, type Frame, type Route } from "./edges";
import { linkKey } from "./layout/activity";
import type { Block, GraphLayout, NodeSize } from "./layout/index";
import type { Layout } from "./layout/options";
import { commonBlock, layerShown } from "./layers";
import { TREE_LAYER, type GraphModel } from "./model";
import { ResolvedShape, frameSize, type ShapeRegistry } from "./shapes";
import { NODE_PROPS, dashArray, edgeStyleVars, mergeStyles, nodeStyleVars, styleParts } from "./styles";
import { escapeHtml, fillTemplate } from "./template";
import { LABEL_POSITIONS, type Anchor, type ArrowKind, type EdgeData, type Id, type LabelPosition, type NodeData, type Point, type Routing, type StyleProps } from "./types";

const SVG = "http://www.w3.org/2000/svg";

/** What templates learn about a node. */
export interface NodeInfo {
  depth: number;
  /** Number of children. */
  children: number;
  /** Number of descendants hidden by collapsing it. */
  hidden: number;
  collapsed: boolean;
  selected: boolean;
}

export type BodyTemplate = (node: NodeData, info: NodeInfo) => string | Node | undefined | null;

export interface GraphTemplates {
  /** The body of every node; `undefined` falls back to the node's template. */
  node_body?: BodyTemplate;
  /** Named body templates, used by `template` names. */
  bodies?: Record<string, BodyTemplate>;
  /** Overrides an outside label: a string (HTML), or null for none; `undefined` keeps the configured one. */
  node_label?: (node: NodeData, position: LabelPosition, info: NodeInfo) => string | null | undefined;
  node_class?: (node: NodeData, info: NodeInfo) => string | undefined | null;
  edge_class?: (edge: EdgeData) => string | undefined | null;
  label_class?: (node: NodeData, position: LabelPosition) => string | undefined | null;
  /** Tooltip text (plain) for a node or an edge; `""` or null for none. */
  tooltip_text?: (item: NodeData | EdgeData, kind: "node" | "edge") => string | undefined | null;
  [name: string]: unknown;
}

/** Measuring, behind an interface so tests (jsdom has no layout) can use fixed sizes. */
export interface Measurer {
  size(el: HTMLElement): { width: number; height: number };
  cssVar(el: Element, name: string): string;
  /** Whether the view can be measured now (connected and shown). */
  ready(root: HTMLElement): boolean;
}

export const domMeasurer: Measurer = {
  // offsetWidth rounds; a pixel of slack keeps text from wrapping when the body gets exactly that width.
  size: (el) => ({ width: el.offsetWidth + 1, height: el.offsetHeight }),
  cssVar: (el, name) => getComputedStyle(el).getPropertyValue(name).trim(),
  ready: (root) => root.isConnected && root.getClientRects().length > 0,
};

export interface RenderContext {
  model: GraphModel;
  shapes: ShapeRegistry;
  templates: GraphTemplates;
  measurer: Measurer;
  selectedNodes: Set<Id>;
  selectedEdges: Set<Id>;
  /** Selected tree edges, by their child node's id. */
  selectedTreeEdges: Set<Id>;
  /** Draw handles on the ends of selected edges (`view.edge_handles`). */
  edgeHandles: boolean;
  collapsible: boolean;
  /** Draw the node menu buttons. */
  menu: boolean;
}

export interface NodeView {
  id: Id;
  el: HTMLElement;
  /** The shape's fill, under the body. */
  path: SVGPathElement;
  /** The shape's stroke, over the body, so the body never covers part of it. */
  outline: SVGPathElement;
  body: HTMLElement;
  shape: ResolvedShape;
  width: number;
  height: number;
  size: NodeSize;
}

export interface EdgeView {
  /** The edge id, or null for a tree edge. */
  id: Id | null;
  /** For tree edges: the child. */
  child?: Id;
  from: Id;
  to: Id;
  layer: string;
  el: SVGGElement;
  label?: HTMLElement;
  route: Route;
  /** The resolved style (named, inline and layer styles merged) and the routing it was drawn with. */
  style: StyleProps;
  routing: Routing;
  /** Drawn to a visible ancestor because an end is collapsed away. */
  collapsed: boolean;
  /** Where the path starts and ends (on the outlines, before arrows). */
  ends: [Point, Point];
  /** The path before it was shortened for arrows: its segments are what the segment handles move. */
  path: Route;
  /** Whether it runs through stored bends. */
  bent: boolean;
}

/** Calls a template, logging failures (the caller falls back). */
function safe<T>(fn: () => T, what: string): T | undefined {
  try {
    return fn();
  } catch (error) {
    console.error(`Graph view: ${what} failed`, error);
    return undefined;
  }
}

const classList = (value: unknown): string[] => (typeof value === "string" ? value.split(/\s+/).filter(Boolean) : []);
const positionClass = (p: LabelPosition) => `grv-label--${p.replace("_", "-")}`;

/** The merged style of a node. */
export function nodeStyle(model: GraphModel, node: NodeData): StyleProps {
  const named = model.nodeStyles();
  const parts: StyleProps[] = [];
  if (named.default) parts.push(named.default);
  parts.push(...styleParts(model.data.view?.node_style, named, "view.node_style"));
  parts.push(...styleParts(node.style, named, `node ${String(node.id)}`));
  return mergeStyles(parts);
}

/** The merged style of an extra edge, or of a node's tree edge. */
export function edgeStyle(model: GraphModel, edge: EdgeData | null, child?: NodeData): StyleProps {
  const named = model.edgeStyles();
  const parts: StyleProps[] = [];
  if (named.default) parts.push(named.default);
  if (edge) {
    parts.push(...styleParts(model.data.view?.edge_style, named, "view.edge_style"));
    parts.push(model.layers.get(model.layerOf(edge))?.style ?? {});
    parts.push(...styleParts(edge.style, named, `edge ${String(edge.id)}`));
  } else {
    parts.push(model.layers.get(TREE_LAYER)?.style ?? {});
    parts.push(...styleParts(child?.parent_edge?.style, named, "parent_edge"));
  }
  return mergeStyles(parts);
}

const MENU_BUTTON = "⋯";

export class Renderer {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly stage: HTMLElement;
  readonly viewport: HTMLElement;
  readonly edgesSvg: SVGSVGElement;
  readonly edgeLabels: HTMLElement;
  readonly nodesLayer: HTMLElement;
  /** Handles on the ends of selected edges, above the nodes. */
  readonly handlesSvg: SVGSVGElement;
  nodes = new Map<Id, NodeView>();
  edges: EdgeView[] = [];
  /** While an edge end is dragged: the anchors to draw that edge with instead of its own. */
  preview: { id: Id | null; child?: Id; source_anchor?: Anchor | null; target_anchor?: Anchor | null; bends?: Point[] | null } | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    root.classList.add("grv");
    root.replaceChildren();
    this.title = div("grv-title");
    this.title.setAttribute("role", "heading");
    this.title.hidden = true;
    this.stage = div("grv-stage");
    this.viewport = div("grv-viewport");
    this.edgesSvg = document.createElementNS(SVG, "svg");
    this.edgesSvg.classList.add("grv-edges");
    this.edgeLabels = div("grv-edge-labels");
    this.nodesLayer = div("grv-nodes");
    this.handlesSvg = document.createElementNS(SVG, "svg");
    this.handlesSvg.classList.add("grv-handles");
    this.viewport.append(this.edgesSvg, this.edgeLabels, this.nodesLayer, this.handlesSvg);
    this.stage.append(this.viewport);
    root.append(this.title, this.stage);
  }

  setTitle(name: string | undefined): void {
    this.title.textContent = name ?? "";
    this.title.hidden = !name;
  }

  info(model: GraphModel, ctx: RenderContext, node: NodeData): NodeInfo {
    const children = model.children(node.id).length;
    return {
      depth: model.depth(node.id),
      children,
      hidden: node.collapsed ? model.descendants(node.id).length : 0,
      collapsed: !!node.collapsed,
      selected: ctx.selectedNodes.has(node.id),
    };
  }

  /** Builds every visible node, measures it, and returns the sizes for the layout. */
  buildNodes(ctx: RenderContext, visible: NodeData[]): Map<Id, NodeSize> {
    const { model, measurer } = ctx;
    this.nodesLayer.replaceChildren();
    this.nodes.clear();
    const pending: { node: NodeData; el: HTMLElement; body: HTMLElement; path: SVGPathElement; outline: SVGPathElement; style: StyleProps; labels: [LabelPosition, HTMLElement][]; info: NodeInfo }[] = [];

    // Write: build every element.
    for (const node of visible) {
      const style = nodeStyle(model, node);
      const info = this.info(model, ctx, node);
      const el = div("grv-node");
      el.dataset.id = String(node.id);
      el.dataset.idType = typeof node.id;
      for (const [name, value] of Object.entries(nodeStyleVars(style))) el.style.setProperty(name, value);
      el.classList.add(...classList(style.class));
      const extra = ctx.templates.node_class ? safe(() => ctx.templates.node_class!(node, info), "node_class") : undefined;
      el.classList.add(...classList(extra));
      if (info.selected) el.classList.add("grv-node--selected");
      if (node.collapsed) el.classList.add("grv-node--collapsed");
      if (node.draggable === false) el.classList.add("grv-node--pinned");
      if (info.children) el.classList.add("grv-node--parent");
      const tip = ctx.templates.tooltip_text ? safe(() => ctx.templates.tooltip_text!(node, "node"), "tooltip_text") : node.tooltip;
      if (tip) el.title = tip;

      const frame = document.createElementNS(SVG, "svg");
      frame.classList.add("grv-frame");
      const path = document.createElementNS(SVG, "path");
      frame.append(path);
      const body = div("grv-body");
      if (style.overflow === "visible") body.classList.add("grv-body--visible");
      fillBody(body, ctx, node, style, info);
      // The stroke is drawn above the body: a body with a background up to the frame's edge
      // (padding 0) would otherwise cover the inner half of it, making the sides look uneven.
      const over = document.createElementNS(SVG, "svg");
      over.classList.add("grv-outline");
      const outline = document.createElementNS(SVG, "path");
      over.append(outline);
      el.append(frame, body, over);

      const labels: [LabelPosition, HTMLElement][] = [];
      const configured = { ...model.data.view?.labels, ...(style.labels as object | undefined), ...node.labels } as Record<LabelPosition, string | null | undefined>;
      for (const position of LABEL_POSITIONS) {
        let html: string | null | undefined = configured[position] === null || configured[position] === undefined ? configured[position] : safe(() => fillTemplate(configured[position]!, node), "label template");
        if (ctx.templates.node_label) {
          const custom = safe(() => ctx.templates.node_label!(node, position, info), "node_label");
          if (custom !== undefined) html = custom;
        }
        if (!html) continue;
        const label = div(`grv-label ${positionClass(position)}`);
        label.innerHTML = html;
        label.classList.add(...classList(ctx.templates.label_class ? safe(() => ctx.templates.label_class!(node, position), "label_class") : undefined));
        el.append(label);
        labels.push([position, label]);
      }
      if (ctx.collapsible && info.children) {
        el.classList.add("grv-node--toggle");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "grv-toggle grv-control";
        toggle.dataset.action = "toggle";
        toggle.textContent = node.collapsed ? `+${info.hidden}` : "−";
        toggle.title = node.collapsed ? "Expand" : "Collapse";
        el.append(toggle);
      }
      if (ctx.menu) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "grv-node-menu-button grv-control";
        button.dataset.action = "node-menu";
        button.textContent = MENU_BUTTON;
        button.title = "Menu";
        el.append(button);
      }
      this.nodesLayer.append(el);
      pending.push({ node, el, body, path, outline, style, labels, info });
    }

    // Read: shapes from CSS, then sizes.
    const sizes = new Map<Id, NodeSize>();
    const resolved = pending.map((p) => {
      const shape = this.resolveShape(ctx, p.el, p.style);
      const padding = num(p.style.padding, 8);
      const fixedW = typeof p.style.width === "number" ? p.style.width : undefined;
      const fixedH = typeof p.style.height === "number" ? p.style.height : undefined;
      const maxWidth = fixedW !== undefined ? shape.contentBox(fixedW, fixedH ?? fixedW).width : num(p.style.max_width, 240);
      p.body.style.maxWidth = `${Math.max(10, maxWidth - 2 * padding)}px`;
      return { shape, padding, fixedW, fixedH };
    });
    const measured = pending.map((p) => ({
      body: measurer.size(p.body),
      labels: p.labels.map(([pos, el]) => [pos, measurer.size(el)] as const),
    }));

    // Write: frames, bodies, label margins.
    pending.forEach((p, i) => {
      const { shape, padding, fixedW, fixedH } = resolved[i];
      const { width, height } = frameSize({
        shape,
        body: measured[i].body,
        padding,
        width: fixedW,
        height: fixedH,
        minWidth: num(p.style.min_width, 40),
        minHeight: num(p.style.min_height, 32),
      });
      p.el.style.width = `${width}px`;
      p.el.style.height = `${height}px`;
      p.el.dataset.shape = shape.name;
      p.path.setAttribute("d", shape.path(width, height));
      p.outline.setAttribute("d", shape.path(width, height));
      const box = shape.contentBox(width, height);
      Object.assign(p.body.style, {
        left: `${box.x + padding}px`,
        top: `${box.y + padding}px`,
        width: `${Math.max(0, box.width - 2 * padding)}px`,
        height: `${Math.max(0, box.height - 2 * padding)}px`,
        maxWidth: "none",
      });
      const gap = num(p.style.label_gap, 4);
      const margins = { top: 0, right: 0, bottom: 0, left: 0 };
      for (const [pos, size] of measured[i].labels) {
        if (pos.startsWith("top")) margins.top = Math.max(margins.top, size.height + gap);
        else if (pos.startsWith("bottom")) margins.bottom = Math.max(margins.bottom, size.height + gap + (pos === "bottom" && p.el.classList.contains("grv-node--toggle") ? 8 : 0));
        else if (pos === "left") margins.left = Math.max(margins.left, size.width + gap);
        else margins.right = Math.max(margins.right, size.width + gap);
      }
      const size = { width, height, margins };
      sizes.set(p.node.id, size);
      this.nodes.set(p.node.id, { id: p.node.id, el: p.el, path: p.path, outline: p.outline, body: p.body, shape, width, height, size });
    });
    return sizes;
  }

  /**
   * Draws a handle on both ends of each selected edge (when `on`), for dragging the ends around
   * their nodes, and, on orthogonal edges, one in the middle of each segment, for moving it across.
   */
  drawHandles(selected: (e: EdgeView) => boolean, on: boolean): void {
    this.handlesSvg.replaceChildren();
    if (!on) return;
    for (const e of this.edges) {
      if (e.collapsed || !selected(e)) continue;
      const handle = (p: Point, className: string, r: number): SVGCircleElement => {
        const c = document.createElementNS(SVG, "circle");
        c.classList.add(className, "grv-control");
        c.setAttribute("cx", String(round(p.x)));
        c.setAttribute("cy", String(round(p.y)));
        c.setAttribute("r", String(r));
        if (e.id !== null) {
          c.dataset.id = String(e.id);
          c.dataset.idType = typeof e.id;
        } else {
          c.dataset.tree = String(e.child);
          c.dataset.treeType = typeof e.child;
        }
        this.handlesSvg.append(c);
        return c;
      };
      if (e.routing === "orthogonal" && isOrthogonal(e.path)) {
        const pts = e.path.points;
        for (let i = 0; i + 1 < pts.length; i++) {
          const [p, q] = [pts[i], pts[i + 1]];
          // Not on short segments, where the dot would sit on an end handle.
          if (Math.hypot(q.x - p.x, q.y - p.y) < 24) continue;
          const c = handle({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, "grv-segment-handle", 4);
          c.dataset.segment = String(i);
          c.classList.add(Math.abs(p.x - q.x) < Math.abs(p.y - q.y) ? "grv-segment-handle--vertical" : "grv-segment-handle--horizontal");
        }
      }
      e.ends.forEach((p, i) => {
        handle(p, "grv-edge-handle", 5).dataset.end = i === 0 ? "source" : "target";
      });
    }
  }

  /** Draws selected edges last, so edges sharing a segment (a tree's bus or spine) don't hide them. */
  raiseSelected(): void {
    for (const e of this.edges) if (e.el.classList.contains("grv-edge--selected")) this.edgesSvg.append(e.el);
  }

  /** The node's shape: from its style, else from CSS (`--grv-shape`), else a rectangle. */
  private resolveShape(ctx: RenderContext, el: HTMLElement, style: StyleProps): ResolvedShape {
    let name = typeof style.shape === "string" ? style.shape : ctx.measurer.cssVar(el, "--grv-shape") || "rect";
    let def = ctx.shapes.get(name);
    if (!def) {
      ctx.shapes.warnOnce(name, `Graph view: unknown shape "${name}" from CSS; drawing a rectangle`);
      name = "rect";
      def = ctx.shapes.get("rect")!;
    }
    const options: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(style)) if (!(key in NODE_PROPS) || key === "radius" || key === "corner") options[key] = value;
    for (const [key, fallback] of Object.entries(def.options ?? {})) {
      if (key in options) continue;
      const css = ctx.measurer.cssVar(el, `--grv-shape-${key}`);
      if (!css) continue;
      if (typeof fallback === "number" && Number.isFinite(Number(css))) options[key] = Number(css);
      else if (typeof fallback === "boolean") options[key] = css === "true";
      else if (typeof fallback === "string") options[key] = css.replace(/^["']|["']$/g, "");
    }
    return new ResolvedShape(name, def, options);
  }

  /** Writes node positions (frame centers in graph coordinates). */
  place(layout: GraphLayout, extra?: Map<Id, { x: number; y: number }>): void {
    for (const [id, view] of this.nodes) {
      const c = layout.centers.get(id);
      if (!c) continue;
      const d = extra?.get(id);
      const x = c.x + (d?.x ?? 0) - view.width / 2;
      const y = c.y + (d?.y ?? 0) - view.height / 2;
      view.el.style.transform = `translate(${round(x)}px, ${round(y)}px)`;
    }
  }

  /** A placed frame, with an optional drag delta. */
  frame(layout: GraphLayout, id: Id, extra?: Map<Id, { x: number; y: number }>): Frame | null {
    const view = this.nodes.get(id);
    const c = layout.centers.get(id);
    if (!view || !c) return null;
    const d = extra?.get(id);
    return { x: c.x + (d?.x ?? 0), y: c.y + (d?.y ?? 0), width: view.width, height: view.height, shape: view.shape };
  }

  /** Draws every shown edge. */
  drawEdges(ctx: RenderContext, layout: GraphLayout, extra?: Map<Id, { x: number; y: number }>): void {
    const { model } = ctx;
    this.edgesSvg.replaceChildren();
    this.edgeLabels.replaceChildren();
    this.edges = [];
    type Planned = { id: Id | null; child?: Id; from: Id; to: Id; layer: string; style: StyleProps; text?: string; item: EdgeData | NodeData; collapsed: boolean };
    const planned: Planned[] = [];
    for (const [id] of this.nodes) {
      const node = model.byId.get(id)!;
      if (node.parent === undefined || !this.nodes.has(node.parent)) continue;
      const block = commonBlock(layout.tree, node.parent, id);
      if (!layerShown(model, TREE_LAYER, block)) continue;
      planned.push({ id: null, child: id, from: node.parent, to: id, layer: TREE_LAYER, style: edgeStyle(model, null, node), text: node.parent_edge?.text, item: node, collapsed: false });
    }
    for (const edge of model.edges) {
      const from = model.visibleAncestor(edge.from);
      const to = model.visibleAncestor(edge.to);
      if (from === to || !this.nodes.has(from) || !this.nodes.has(to)) continue;
      const layer = model.layerOf(edge);
      if (!layerShown(model, layer, commonBlock(layout.tree, from, to))) continue;
      planned.push({ id: edge.id, from, to, layer, style: edgeStyle(model, edge), text: edge.text, item: edge, collapsed: from !== edge.from || to !== edge.to });
    }
    // Parallel edges between the same pair are spread apart.
    const groups = new Map<string, Planned[]>();
    for (const p of planned) {
      const key = JSON.stringify([p.from, p.to].map(String).sort());
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(p);
    }
    // First what decides each route, so activity network edges can get their ports (one per layer at each side of a node).
    type Prepared = { p: Planned; a: Frame; b: Frame; bow: number; info: ReturnType<GraphLayout["treeInfo"]["get"]>; block: Block; activity: Layout | null; routing: Routing; sourceAnchor?: Anchor; targetAnchor?: Anchor; anchored: boolean; bends?: Point[] };
    const prepared: Prepared[] = [];
    for (const p of planned) {
      const a = this.frame(layout, p.from, extra);
      const b = this.frame(layout, p.to, extra);
      if (!a || !b) continue;
      const group = groups.get(JSON.stringify([p.from, p.to].map(String).sort()))!;
      const index = group.indexOf(p);
      const sign = String(p.from) < String(p.to) ? 1 : -1;
      const bow = group.length > 1 ? (index - (group.length - 1) / 2) * 28 * sign : 0;
      const info = p.id === null ? layout.treeInfo.get(p.from) : undefined;
      // In an activity network, edges default to the block's routing and run between its columns.
      const block = commonBlock(layout.tree, p.from, p.to);
      const activity = block.layout.type === "activity_network" ? block.layout : null;
      const routing = (p.style.routing as Routing | undefined) ?? (info ? info.routing : activity ? activity.routing : "straight");
      // Anchored ends (stored, or being dragged); not on an edge redrawn to a collapsed ancestor.
      const own = p.id === null ? (p.item as NodeData).parent_edge : (p.item as EdgeData);
      const pv = this.preview && (p.id !== null ? this.preview.id === p.id : this.preview.id === null && this.preview.child === p.child) ? this.preview : null;
      const pick = <K extends "source_anchor" | "target_anchor" | "bends">(key: K): NonNullable<NonNullable<typeof own>[K]> | undefined =>
        (p.collapsed ? undefined : pv && key in pv ? (pv[key] ?? undefined) : (own?.[key] ?? undefined)) as NonNullable<NonNullable<typeof own>[K]> | undefined;
      const sourceAnchor = pick("source_anchor");
      const targetAnchor = pick("target_anchor");
      // Stored bends, in graph coordinates; only orthogonal edges run through them.
      const stored = routing === "orthogonal" ? pick("bends") : undefined;
      const origin = bendOrigin(a, b);
      const bends = stored?.length ? stored.map((q) => ({ x: origin.x + q.x, y: origin.y + q.y })) : undefined;
      const anchored = sourceAnchor !== undefined || targetAnchor !== undefined || bends !== undefined;
      prepared.push({ p, a, b, bow, info, block, activity, routing, sourceAnchor, targetAnchor, anchored, bends });
    }
    const ported = prepared.filter((x) => !x.anchored && x.activity && x.routing === "orthogonal");
    const ports = new Map<Planned, Ports>();
    activityPorts(ported.map((x) => ({ from: x.p.from, to: x.p.to, layer: x.p.layer, a: x.a, b: x.b, direction: x.activity!.direction }))).forEach((pt, i) => ports.set(ported[i].p, pt));
    // Routes next, so the turns of activity network edges can be spread into lanes before drawing.
    const routed: { p: Planned; r: Route; routing: Routing; bent: boolean; lanes?: Omit<LaneEdge, "route"> }[] = [];
    for (const { p, a, b, bow, info, block, activity, routing, sourceAnchor, targetAnchor, anchored, bends } of prepared) {
      const among = !anchored && activity && routing === "orthogonal" ? activityRoute(a, b, activity.direction, activity.levelGap, layout.activityLinks.get(linkKey(p.from, p.to)), ports.get(p)) : null;
      let r: Route = bends
        ? bentRoute(a, b, bends, sourceAnchor, targetAnchor)
        : anchored
        ? anchoredRoute(a, b, routing, sourceAnchor, targetAnchor)
        : info && routing === "orthogonal" && p.id === null
          ? treeRoute(a, b, info, !!info.assistants?.has(p.to))
          : (among ?? route(a, b, routing, bow));
      if (!anchored && info && routing === "orthogonal" && p.id === null && a.shape.name !== "rect") {
        // The bus starts on the parent's outline, not its bounding box.
        r = clipStart(r, a);
      }
      routed.push({ p, r, routing, bent: bends !== undefined, lanes: among && activity ? { from: p.from, to: p.to, layer: p.layer, direction: activity.direction, gap: activity.levelGap, group: block.index } : undefined });
    }
    const laned = routed.filter((x) => x.lanes);
    spreadLanes(laned.map((x) => ({ ...x.lanes!, route: x.r }))).forEach((r, i) => (laned[i].r = r));
    for (const { p, r: routedR, routing, bent } of routed) {
      let r = routedR;
      const strokeWidth = num(p.style.stroke_width, 1.5);
      const size = arrowSize(strokeWidth);
      const sourceKind = (p.style.source_arrow as ArrowKind | undefined) ?? "none";
      const targetKind = (p.style.target_arrow as ArrowKind | undefined) ?? (p.id === null ? "none" : "arrow");
      const start = endOf(reverse(r));
      const end = endOf(r);
      r = shortenEnd(r, arrowInset(targetKind, size));
      r = reverse(shortenEnd(reverse(r), arrowInset(sourceKind, size)));

      const g = document.createElementNS(SVG, "g");
      g.classList.add("grv-edge", `grv-layer--${p.layer}`);
      if (p.id === null) {
        g.classList.add("grv-edge--tree");
        g.dataset.tree = String(p.child);
        g.dataset.treeType = typeof p.child;
        if (ctx.selectedTreeEdges.has(p.child!)) g.classList.add("grv-edge--selected");
      } else {
        g.dataset.id = String(p.id);
        g.dataset.idType = typeof p.id;
        if (ctx.selectedEdges.has(p.id)) g.classList.add("grv-edge--selected");
      }
      if (p.collapsed) g.classList.add("grv-edge--collapsed");
      g.classList.add(...classList(p.style.class));
      if (p.id !== null && ctx.templates.edge_class) g.classList.add(...classList(safe(() => ctx.templates.edge_class!(p.item as EdgeData), "edge_class")));
      for (const [name, value] of Object.entries(edgeStyleVars(p.style))) g.style.setProperty(name, value);
      const d = routePath(r);
      const hit = svgPath("grv-edge-hit", d);
      const line = svgPath("grv-edge-line", d);
      const dash = dashArray(p.collapsed ? "dashed" : p.style.dash, strokeWidth);
      if (dash) line.setAttribute("stroke-dasharray", dash);
      g.append(hit, line);
      for (const [kind, at] of [[sourceKind, start], [targetKind, end]] as const) {
        const arrow = arrowPath(kind, at.tip, at.dir, size);
        if (arrow) g.append(svgPath(`grv-arrow grv-arrow--${arrow.fill}`, arrow.d));
      }
      if (p.id !== null) {
        const tip = ctx.templates.tooltip_text ? safe(() => ctx.templates.tooltip_text!(p.item, "edge"), "tooltip_text") : (p.item as EdgeData).tooltip;
        if (tip) {
          const title = document.createElementNS(SVG, "title");
          title.textContent = tip;
          g.append(title);
        }
      }
      this.edgesSvg.append(g);
      const view: EdgeView = { id: p.id, child: p.child, from: p.from, to: p.to, layer: p.layer, el: g, route: r, style: p.style, routing, collapsed: p.collapsed, ends: [start.tip, end.tip], path: routedR, bent };
      if (p.text) {
        const label = div("grv-edge-label");
        label.innerHTML = safe(() => fillTemplate(p.text!, p.item), "edge label") ?? escapeHtml(p.text);
        const m = midpoint(r);
        label.style.transform = `translate(${round(m.x)}px, ${round(m.y)}px) translate(-50%, -50%)`;
        if (p.id !== null) {
          label.dataset.id = String(p.id);
          label.dataset.idType = typeof p.id;
          if (ctx.selectedEdges.has(p.id)) label.classList.add("grv-edge-label--selected");
        } else {
          label.dataset.tree = String(p.child);
          label.dataset.treeType = typeof p.child;
          if (ctx.selectedTreeEdges.has(p.child!)) label.classList.add("grv-edge-label--selected");
        }
        this.edgeLabels.append(label);
        view.label = label;
      }
      this.edges.push(view);
    }
    this.raiseSelected();
    this.drawHandles((e) => (e.id !== null ? ctx.selectedEdges.has(e.id) : e.child !== undefined && ctx.selectedTreeEdges.has(e.child)), ctx.edgeHandles);
  }
}

/** Moves a route's first point onto the frame's outline, along the first segment. */
function clipStart(r: Route, f: Frame): Route {
  if (r.kind !== "poly" || r.points.length < 2) return r;
  const [p0, p1] = r.points;
  const b = boundaryPoint(f, { x: f.x + (p1.x - p0.x) * 1000, y: f.y + (p1.y - p0.y) * 1000 });
  // Only when the segment leaves from the frame's center line (the usual bus).
  if (Math.abs(p0.x - f.x) < 1 || Math.abs(p0.y - f.y) < 1) return { kind: "poly", points: [b, ...r.points.slice(1)] };
  return r;
}

function fillBody(body: HTMLElement, ctx: RenderContext, node: NodeData, style: StyleProps, info: NodeInfo): void {
  const { templates, model } = ctx;
  const put = (content: string | Node | null | undefined): boolean => {
    if (content === undefined || content === null) return false;
    if (typeof content === "string") body.innerHTML = content;
    else body.replaceChildren(content);
    return true;
  };
  const fallback = () => {
    body.textContent = node.text ?? "";
    body.dataset.plainText = node.text ?? "";
  };
  if (templates.node_body && put(safe(() => templates.node_body!(node, info), "node_body"))) return;
  const name = node.template ?? (style.template as string | undefined) ?? model.data.view?.template;
  if (name !== undefined) {
    const fn = templates.bodies?.[name];
    if (fn) {
      if (put(safe(() => fn(node, info), `template "${name}"`))) return;
    } else {
      const template = model.data.templates?.[name];
      if (template !== undefined && put(safe(() => fillTemplate(template, node), `template "${name}"`))) return;
    }
  }
  fallback();
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function svgPath(className: string, d: string): SVGPathElement {
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("class", className);
  path.setAttribute("d", d);
  return path;
}

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const round = (n: number) => Math.round(n * 10) / 10;
