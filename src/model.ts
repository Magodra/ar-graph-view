/**
 * The model: validated data, the parent tree, and the edit rules.
 *
 * Nodes and edges are kept in the data format, since templates and custom
 * attributes read them as they are; derived structures (resolved layouts,
 * styles) are camelCase. Every edit is a function from data to new data that
 * is then parsed again, so an invalid edit never changes anything and a
 * rollback is restoring the previous data.
 */
import type { EdgeData, GraphData, Id, LayoutType, NodeData, NodePatchData, EdgePatchData, Point, StyleProps } from "./types";
import { ARRANGEMENTS, LAYOUT_TYPES, LayoutError, resolveLayout, type Layout } from "./layout/options";
import { StyleError, mergeStyles, styleParts, validateLabels, validateStyle } from "./styles";
import { compileTemplate } from "./template";
import type { ShapeRegistry } from "./shapes";

export type GraphErrorCode = "not_found" | "conflict" | "invalid";

/** An edit or data that can't be applied; nothing was changed. */
export class GraphError extends Error {
  constructor(
    readonly code: GraphErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

const invalid = (message: string) => new GraphError("invalid", message);

export const KNOWN_NODE_FIELDS = new Set(["id", "text", "parent", "style", "template", "labels", "layout", "arrange", "assistant", "collapsed", "offset", "position", "draggable", "parent_edge", "tooltip"]);
export const KNOWN_EDGE_FIELDS = new Set(["id", "from", "to", "layer", "text", "style", "tooltip", "source_anchor", "target_anchor", "bends"]);
const VIEW_FIELDS = new Set(["id", "name", "layout", "template", "labels", "node_style", "edge_style", "labels_in_layout", "collapsible", "reparent", "selection", "fit", "edge_handles", "node_defaults", "height", "zoom"]);

export const TREE_LAYER = "tree";
export const DEFAULT_LAYER = "links";

export interface LinkLayer {
  name: string;
  text: string;
  style: StyleProps;
  visible: boolean;
  layouts: LayoutType[];
}

const isId = (v: unknown): v is Id => (typeof v === "string" && v !== "") || (typeof v === "number" && Number.isFinite(v));
/** An anchor: finite x and y from -1 to 1, not both 0. */
function checkAnchors(item: { source_anchor?: unknown; target_anchor?: unknown }, where: string): void {
  for (const key of ["source_anchor", "target_anchor"] as const) {
    const a = item[key] as { x?: unknown; y?: unknown } | undefined;
    if (a === undefined) continue;
    const ok =
      a !== null && typeof a === "object" && typeof a.x === "number" && typeof a.y === "number" &&
      Number.isFinite(a.x) && Number.isFinite(a.y) && Math.abs(a.x) <= 1 && Math.abs(a.y) <= 1 && (a.x !== 0 || a.y !== 0);
    if (!ok) throw invalid(`${where}: ${key} must be { x, y } with numbers from -1 to 1, not both 0`);
  }
  const bends = (item as { bends?: unknown }).bends;
  if (bends !== undefined && (!Array.isArray(bends) || !bends.every(isPoint))) throw invalid(`${where}: bends must be a list of { x, y } with numbers`);
}

const isPoint = (v: unknown): v is Point =>
  !!v && typeof v === "object" && typeof (v as Point).x === "number" && typeof (v as Point).y === "number" && Number.isFinite((v as Point).x) && Number.isFinite((v as Point).y);

/** Deep copy of JSON-like data. */
export const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

export interface ParseContext {
  shapes: ShapeRegistry;
  /** Body template names known from JavaScript (`templates.bodies`). */
  bodies?: Iterable<string>;
}

export class GraphModel {
  readonly data: GraphData;
  readonly nodes: NodeData[];
  readonly edges: EdgeData[];
  readonly byId = new Map<Id, NodeData>();
  readonly edgeById = new Map<Id, EdgeData>();
  /** Children in sibling order; `null` holds the top-level nodes. */
  private readonly childMap = new Map<Id | null, NodeData[]>();
  readonly rootLayout: Layout;
  /** Each node's own layout, for nodes that have one. */
  readonly nodeLayouts = new Map<Id, Layout>();
  readonly layers = new Map<string, LinkLayer>();

  private constructor(data: GraphData, ctx: ParseContext) {
    this.data = data;
    this.nodes = data.nodes;
    this.edges = data.edges ?? [];
    const view = data.view ?? {};
    const nodeStyles = data.styles?.nodes ?? {};
    const edgeStyles = data.styles?.edges ?? {};
    const templates = data.templates ?? {};
    const layouts = data.layouts ?? {};
    const bodyNames = new Set(ctx.bodies ?? []);

    const wrap = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (error) {
        if (error instanceof StyleError || error instanceof LayoutError) throw invalid(error.message);
        throw error;
      }
    };

    // View settings.
    for (const key of Object.keys(view)) if (!VIEW_FIELDS.has(key)) throw invalid(`view: unknown setting "${key}"`);
    if (view.node_defaults !== undefined) {
      const d = view.node_defaults;
      if (d === null || typeof d !== "object" || Array.isArray(d)) throw invalid("view: node_defaults must be an object");
      for (const key of ["id", "parent"]) if (key in d) throw invalid(`view: node_defaults can't set "${key}"`);
    }
    for (const key of ["labels_in_layout", "collapsible", "reparent", "selection", "fit", "edge_handles"] as const) {
      if (view[key] !== undefined && typeof view[key] !== "boolean") throw invalid(`view.${key} must be true or false`);
    }
    if (view.name !== undefined && typeof view.name !== "string") throw invalid("view.name must be a string");
    if (view.height !== undefined && (typeof view.height !== "number" || view.height <= 0)) throw invalid("view.height must be a positive number");
    if (view.labels !== undefined) wrap(() => validateLabels(view.labels, "view.labels"));

    // Styles, templates, named layouts.
    for (const [name, style] of Object.entries(nodeStyles)) wrap(() => validateStyle(style, "node", ctx.shapes, `styles.nodes.${name}`));
    for (const [name, style] of Object.entries(edgeStyles)) wrap(() => validateStyle(style, "edge", ctx.shapes, `styles.edges.${name}`));
    for (const [name, template] of Object.entries(templates)) {
      if (typeof template !== "string") throw invalid(`templates.${name} must be a string`);
      try {
        compileTemplate(template);
      } catch (error) {
        throw invalid(`templates.${name}: ${(error as Error).message}`);
      }
    }
    const checkTemplateName = (name: unknown, where: string) => {
      if (name === undefined) return;
      if (typeof name !== "string" || (!Object.hasOwn(templates, name) && !bodyNames.has(name))) throw invalid(`${where}: unknown template ${JSON.stringify(name)}`);
    };
    checkTemplateName(view.template, "view.template");
    for (const [name, style] of Object.entries(nodeStyles)) checkTemplateName(style.template, `styles.nodes.${name}`);
    for (const [name, layout] of Object.entries(layouts)) wrap(() => resolveLayout(layout, layouts, false, `layouts.${name}`));
    const checkStyleRef = (ref: unknown, kind: "node" | "edge", where: string) =>
      wrap(() => {
        const parts = styleParts(ref as never, kind === "node" ? nodeStyles : edgeStyles, where);
        for (const part of parts) validateStyle(part, kind, ctx.shapes, where);
        if (kind === "node") checkTemplateName(mergeStyles(parts).template, where);
      });
    checkStyleRef(view.node_style, "node", "view.node_style");
    checkStyleRef(view.edge_style, "edge", "view.edge_style");
    this.rootLayout = wrap(() => resolveLayout(view.layout ?? "tree", layouts, true, "view.layout"));

    // Link layers.
    const layerData = data.link_layers ?? {};
    for (const name of [TREE_LAYER, DEFAULT_LAYER, ...Object.keys(layerData)]) {
      if (this.layers.has(name)) continue;
      const l = layerData[name] ?? {};
      const where = `link_layers.${name}`;
      if (l === null || typeof l !== "object") throw invalid(`${where} must be an object`);
      for (const key of Object.keys(l)) if (!["text", "style", "visible", "layouts"].includes(key)) throw invalid(`${where}: unknown setting "${key}"`);
      if (l.visible !== undefined && typeof l.visible !== "boolean") throw invalid(`${where}.visible must be true or false`);
      if (l.text !== undefined && typeof l.text !== "string") throw invalid(`${where}.text must be a string`);
      if (l.layouts !== undefined && (!Array.isArray(l.layouts) || l.layouts.some((t) => !LAYOUT_TYPES.includes(t)))) {
        throw invalid(`${where}.layouts: unknown layout type`);
      }
      const defaultStyle = name === TREE_LAYER && edgeStyles.tree ? "tree" : undefined;
      const style = wrap(() => {
        const parts = styleParts(l.style ?? defaultStyle, edgeStyles, where);
        for (const part of parts) validateStyle(part, "edge", ctx.shapes, where);
        return mergeStyles(parts);
      });
      this.layers.set(name, { name, text: l.text ?? name, style, visible: l.visible ?? true, layouts: l.layouts ?? [...LAYOUT_TYPES] });
    }
    for (const layout of [this.rootLayout, ...Object.values(layouts).map((l) => wrap(() => resolveLayout(l, layouts, false)))]) {
      for (const name of layout.links ?? []) if (!this.layers.has(name)) throw invalid(`layout links: unknown layer "${name}"`);
    }

    // Nodes.
    if (!Array.isArray(data.nodes)) throw invalid("nodes must be a list");
    for (const node of this.nodes) {
      if (!node || typeof node !== "object") throw invalid("A node must be an object");
      if (!isId(node.id)) throw invalid(`Node id must be a string or a number, got ${JSON.stringify(node.id)}`);
      if (this.byId.has(node.id)) throw invalid(`Duplicate node id ${JSON.stringify(node.id)}`);
      this.byId.set(node.id, node);
    }
    for (const node of this.nodes) {
      const where = `node ${JSON.stringify(node.id)}`;
      if (node.parent !== undefined && !this.byId.has(node.parent)) throw invalid(`${where}: unknown parent ${JSON.stringify(node.parent)}`);
      if (node.text !== undefined && typeof node.text !== "string") throw invalid(`${where}: text must be a string`);
      if (node.tooltip !== undefined && typeof node.tooltip !== "string") throw invalid(`${where}: tooltip must be a string`);
      for (const key of ["collapsed", "draggable", "assistant"] as const) {
        if (node[key] !== undefined && typeof node[key] !== "boolean") throw invalid(`${where}: ${key} must be true or false`);
      }
      for (const key of ["offset", "position"] as const) {
        if (node[key] !== undefined && !isPoint(node[key])) throw invalid(`${where}: ${key} must be { x, y } with numbers`);
      }
      if (node.arrange !== undefined && !ARRANGEMENTS.includes(node.arrange)) throw invalid(`${where}: arrange must be one of ${ARRANGEMENTS.join(", ")}`);
      if (node.labels !== undefined) wrap(() => validateLabels(node.labels, `${where}: labels`));
      checkTemplateName(node.template, where);
      checkStyleRef(node.style, "node", where);
      if (node.parent_edge !== undefined) {
        if (!node.parent_edge || typeof node.parent_edge !== "object") throw invalid(`${where}: parent_edge must be an object`);
        checkStyleRef(node.parent_edge.style, "edge", `${where}: parent_edge`);
        checkAnchors(node.parent_edge, `${where}: parent_edge`);
      }
      if (node.layout !== undefined && node.layout !== null) {
        const layout = wrap(() => resolveLayout(node.layout, layouts, false, `${where}: layout`));
        for (const name of layout.links ?? []) if (!this.layers.has(name)) throw invalid(`${where}: layout links: unknown layer "${name}"`);
        this.nodeLayouts.set(node.id, layout);
      }
      const key = node.parent ?? null;
      let list = this.childMap.get(key);
      if (!list) this.childMap.set(key, (list = []));
      list.push(node);
    }
    // Cycles: every node must reach the top.
    const ok = new Set<Id>();
    for (const node of this.nodes) {
      const path = new Set<Id>();
      let current: NodeData | undefined = node;
      while (current && !ok.has(current.id)) {
        if (path.has(current.id)) throw invalid(`Parent cycle through node ${JSON.stringify(current.id)}`);
        path.add(current.id);
        current = current.parent === undefined ? undefined : this.byId.get(current.parent);
      }
      for (const id of path) ok.add(id);
    }

    // Edges.
    if (data.edges !== undefined && !Array.isArray(data.edges)) throw invalid("edges must be a list");
    for (const edge of this.edges) {
      if (!edge || typeof edge !== "object") throw invalid("An edge must be an object");
      if (!isId(edge.id)) throw invalid(`Edge id must be a string or a number, got ${JSON.stringify(edge.id)}`);
      const where = `edge ${JSON.stringify(edge.id)}`;
      if (this.edgeById.has(edge.id)) throw invalid(`Duplicate edge id ${JSON.stringify(edge.id)}`);
      if (!this.byId.has(edge.from)) throw invalid(`${where}: unknown node ${JSON.stringify(edge.from)} in from`);
      if (!this.byId.has(edge.to)) throw invalid(`${where}: unknown node ${JSON.stringify(edge.to)} in to`);
      if (edge.from === edge.to) throw invalid(`${where}: from and to are the same node`);
      if (edge.layer !== undefined) {
        if (edge.layer === TREE_LAYER) throw invalid(`${where}: the layer "tree" is reserved for parent links`);
        if (!this.layers.has(edge.layer)) throw invalid(`${where}: unknown layer "${String(edge.layer)}"`);
      }
      if (edge.text !== undefined && typeof edge.text !== "string") throw invalid(`${where}: text must be a string`);
      checkStyleRef(edge.style, "edge", where);
      checkAnchors(edge, where);
      this.edgeById.set(edge.id, edge);
    }
  }

  /** Validates data (a deep copy is kept) and builds the model. Throws a `GraphError` (`invalid`). */
  static parse(data: GraphData, ctx: ParseContext): GraphModel {
    if (!data || typeof data !== "object") throw invalid("Graph data must be an object");
    return new GraphModel(clone(data), ctx);
  }

  /** A copy of the current data. */
  toData(): GraphData {
    return clone(this.data);
  }

  node(id: Id): NodeData {
    const node = this.byId.get(id);
    if (!node) throw new GraphError("not_found", `Unknown node ${JSON.stringify(id)}`);
    return node;
  }

  edge(id: Id): EdgeData {
    const edge = this.edgeById.get(id);
    if (!edge) throw new GraphError("not_found", `Unknown edge ${JSON.stringify(id)}`);
    return edge;
  }

  children(id: Id | null): NodeData[] {
    return this.childMap.get(id) ?? [];
  }

  parentOf(id: Id): NodeData | undefined {
    const parent = this.byId.get(id)?.parent;
    return parent === undefined ? undefined : this.byId.get(parent);
  }

  depth(id: Id): number {
    let depth = 0;
    let node = this.parentOf(id);
    while (node) {
      depth++;
      node = this.parentOf(node.id);
    }
    return depth;
  }

  /** Whether `id` is `ancestor` or below it. */
  isInSubtree(id: Id, ancestor: Id): boolean {
    let node: NodeData | undefined = this.byId.get(id);
    while (node) {
      if (node.id === ancestor) return true;
      node = node.parent === undefined ? undefined : this.byId.get(node.parent);
    }
    return false;
  }

  descendants(id: Id): NodeData[] {
    const out: NodeData[] = [];
    const walk = (parent: Id) => {
      for (const child of this.children(parent)) {
        out.push(child);
        walk(child.id);
      }
    };
    walk(id);
    return out;
  }

  /** Whether a node is shown (no collapsed ancestor). */
  isVisible(id: Id): boolean {
    let node = this.parentOf(id);
    while (node) {
      if (node.collapsed) return false;
      node = this.parentOf(node.id);
    }
    return this.byId.has(id);
  }

  /** The node itself if visible, else its nearest visible ancestor. */
  visibleAncestor(id: Id): Id {
    let result: Id = id;
    let node = this.parentOf(id);
    while (node) {
      if (node.collapsed) result = node.id;
      node = this.parentOf(node.id);
    }
    return result;
  }

  /** The edge's layer name. */
  layerOf(edge: EdgeData): string {
    return edge.layer ?? DEFAULT_LAYER;
  }

  edgeStyles(): Record<string, StyleProps> {
    return this.data.styles?.edges ?? {};
  }

  nodeStyles(): Record<string, StyleProps> {
    return this.data.styles?.nodes ?? {};
  }
}

// ---------------------------------------------------------------------------
// Edit rules: data → new data. The caller parses the result, which validates it.

const findIndex = (data: GraphData, id: Id): number => {
  const index = data.nodes.findIndex((n) => n.id === id);
  if (index < 0) throw new GraphError("not_found", `Unknown node ${JSON.stringify(id)}`);
  return index;
};

/** Removes `null` values (clearing a field) and sets the rest. */
const applyPatch = <T extends object>(target: T, patch: Record<string, unknown>): T => {
  const out = { ...target } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (value !== undefined) out[key] = clone(value);
  }
  return out as T;
};

/** Moves node `id` (already with its new `parent`) to sibling position `index` among its siblings in `data.nodes`. */
function placeAmongSiblings(data: GraphData, node: NodeData, index: number | undefined): void {
  const parent = node.parent ?? null;
  const siblings = data.nodes.filter((n) => (n.parent ?? null) === parent && n.id !== node.id);
  data.nodes = data.nodes.filter((n) => n.id !== node.id);
  let at: number;
  if (index !== undefined && index >= 0 && index < siblings.length) {
    at = data.nodes.indexOf(siblings[index]);
  } else if (siblings.length) {
    at = data.nodes.indexOf(siblings[siblings.length - 1]) + 1;
  } else if (parent !== null) {
    at = data.nodes.findIndex((n) => n.id === parent) + 1;
  } else {
    at = data.nodes.length;
  }
  data.nodes.splice(at, 0, node);
}

export function addNodeTo(data: GraphData, node: NodeData, parent: Id | null | undefined, index?: number): GraphData {
  if (!node || typeof node !== "object" || !isId(node.id)) throw invalid("A new node needs an id");
  if (data.nodes.some((n) => n.id === node.id)) throw new GraphError("conflict", `Node id ${JSON.stringify(node.id)} is in use`);
  const next = clone(data);
  const added = clone(node);
  const p = parent === undefined ? added.parent : parent;
  if (p === null || p === undefined) delete added.parent;
  else {
    if (!next.nodes.some((n) => n.id === p)) throw new GraphError("not_found", `Unknown parent ${JSON.stringify(p)}`);
    added.parent = p;
  }
  placeAmongSiblings(next, added, index);
  return next;
}

export function patchNode(data: GraphData, id: Id, patch: NodePatchData): GraphData {
  if ("id" in patch && patch.id !== id) throw invalid("A node's id can't change");
  const next = clone(data);
  const i = findIndex(next, id);
  const { index, ...rest } = patch;
  const before = next.nodes[i];
  const updated = applyPatch(before, rest);
  next.nodes[i] = updated;
  if ("parent" in patch) {
    if (patch.parent !== null && patch.parent !== undefined) {
      if (!next.nodes.some((n) => n.id === patch.parent)) throw new GraphError("not_found", `Unknown parent ${JSON.stringify(patch.parent)}`);
      // A cycle: the new parent is inside the node's subtree.
      let p: NodeData | undefined = next.nodes.find((n) => n.id === patch.parent);
      while (p) {
        if (p.id === id) throw invalid("A node can't be moved under itself or its descendants");
        const pid: Id | undefined = p.parent;
        p = pid === undefined ? undefined : next.nodes.find((n) => n.id === pid);
      }
    }
    placeAmongSiblings(next, updated, typeof index === "number" ? index : undefined);
  } else if (typeof index === "number") {
    placeAmongSiblings(next, updated, index);
  }
  return next;
}

export function removeNodeFrom(data: GraphData, id: Id, children: "remove" | "lift" = "remove"): { data: GraphData; removed: Id[]; edges: Id[]; lifted: Id[] } {
  const next = clone(data);
  const i = findIndex(next, id);
  const node = next.nodes[i];
  const removed = new Set<Id>([id]);
  const lifted: Id[] = [];
  if (children === "remove") {
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of next.nodes) {
        if (n.parent !== undefined && removed.has(n.parent) && !removed.has(n.id)) {
          removed.add(n.id);
          grew = true;
        }
      }
    }
  } else {
    for (const n of next.nodes) {
      if (n.parent === id) {
        if (node.parent === undefined) delete n.parent;
        else n.parent = node.parent;
        delete n.offset;
        lifted.push(n.id);
      }
    }
    // Lifted children take the removed node's place among its siblings.
    const liftedNodes = next.nodes.filter((n) => lifted.includes(n.id));
    next.nodes = next.nodes.filter((n) => !lifted.includes(n.id));
    next.nodes.splice(next.nodes.indexOf(node), 0, ...liftedNodes);
  }
  next.nodes = next.nodes.filter((n) => !removed.has(n.id));
  const edges = (next.edges ?? []).filter((e) => removed.has(e.from) || removed.has(e.to)).map((e) => e.id);
  if (next.edges) next.edges = next.edges.filter((e) => !edges.includes(e.id));
  return { data: next, removed: [...removed], edges, lifted };
}

export function addEdgeTo(data: GraphData, edge: EdgeData): GraphData {
  if (!edge || typeof edge !== "object" || !isId(edge.id)) throw invalid("A new edge needs an id");
  if ((data.edges ?? []).some((e) => e.id === edge.id)) throw new GraphError("conflict", `Edge id ${JSON.stringify(edge.id)} is in use`);
  const next = clone(data);
  next.edges = [...(next.edges ?? []), clone(edge)];
  return next;
}

export function patchEdge(data: GraphData, id: Id, patch: EdgePatchData): GraphData {
  if ("id" in patch && patch.id !== id) throw invalid("An edge's id can't change");
  const next = clone(data);
  const edges = next.edges ?? [];
  const i = edges.findIndex((e) => e.id === id);
  if (i < 0) throw new GraphError("not_found", `Unknown edge ${JSON.stringify(id)}`);
  edges[i] = applyPatch(edges[i], patch);
  return next;
}

export function removeEdgeFrom(data: GraphData, id: Id): GraphData {
  const next = clone(data);
  const edges = next.edges ?? [];
  if (!edges.some((e) => e.id === id)) throw new GraphError("not_found", `Unknown edge ${JSON.stringify(id)}`);
  next.edges = edges.filter((e) => e.id !== id);
  return next;
}

export function patchView(data: GraphData, patch: Record<string, unknown>): GraphData {
  const next = clone(data);
  const { link_layers, ...view } = patch;
  next.view = applyPatch(next.view ?? {}, view);
  if (link_layers && typeof link_layers === "object") {
    next.link_layers = { ...next.link_layers };
    for (const [name, settings] of Object.entries(link_layers as Record<string, Record<string, unknown>>)) {
      next.link_layers[name] = applyPatch(next.link_layers[name] ?? {}, settings);
    }
  }
  return next;
}

/** Applies several node patches at once. */
export function patchNodes(data: GraphData, patches: (NodePatchData & { id: Id })[]): GraphData {
  let next = data;
  for (const { id, ...patch } of patches) next = patchNode(next, id, patch);
  return next;
}

/** Ids for nodes the menu creates: "n1", "n2", ... not in use. */
export function uniqueId(data: GraphData, prefix = "n"): string {
  const used = new Set(data.nodes.map((n) => String(n.id)));
  for (const e of data.edges ?? []) used.add(String(e.id));
  let i = 1;
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}
