/**
 * Public entry. Exports the library, plus a default instance for script-tag
 * use: `graph.init("id")`, then `graph.parse(data)`. Use `new GraphView(...)`
 * for several views on a page.
 */
import type { ControlsOptions } from "./menu";
import type { GraphTemplates } from "./render";
import type { ShapeDefinition } from "./shapes";
import type { DropTarget, EdgeData, EdgePatchData, GraphData, Id, LayoutRef, NodeData, NodePatchData, Point } from "./types";
import { GraphView, type DetourKey, type GraphEvents, type GraphEventName, type GraphHandlers, type GraphOptions } from "./view";
import type { ViewportState } from "./viewport";

export * from "./types";
export { ApiError, RestClient } from "./api";
// The model is exported so JavaScript backends and mock servers can apply the same edit rules.
export {
  GraphError,
  GraphModel,
  addEdgeTo,
  addNodeTo,
  patchEdge,
  patchNode,
  patchNodes,
  patchView,
  removeEdgeFrom,
  removeNodeFrom,
  uniqueId,
  type GraphErrorCode,
  type LinkLayer,
} from "./model";
export { PRESETS, resolveLayout, type Layout } from "./layout/options";
export { layoutGraph, buildBlocks, type Block, type BlockTree, type GraphLayout, type NodeSize } from "./layout/index";
export { ShapeError, ShapeRegistry, globalShapes, polygonBoundary, frameSize, type ShapeDefinition, type ShapeOptions } from "./shapes";
export { escapeHtml, fillTemplate } from "./template";
export { DEFAULT_TEXTS, type ControlsOptions, type MenuItem, type MenuTexts, type NewNodeContext } from "./menu";
export type { GraphTemplates, Measurer, NodeInfo, BodyTemplate } from "./render";
export type { ViewportState } from "./viewport";
export {
  GraphView,
  SaveCancelledError,
  type GraphEvents,
  type GraphEventName,
  type GraphHandlers,
  type GraphOptions,
  type DetourKey,
  type LayerInfo,
  type NodeBox,
  type NodeShape,
  type DrawnEdgeStyle,
  type NodeMove,
  type SaveAction,
} from "./view";

let current: GraphView | undefined;

/** The default instance's templates: fill in before or after `init` (call `render` after changing them once data is loaded). */
export const templates: GraphTemplates = { bodies: {} };

function instance(): GraphView {
  if (!current) throw new Error("Call graph.init(container) first");
  return current;
}

export function init(container: string | HTMLElement, options?: GraphOptions): GraphView {
  current?.destroy();
  current = new GraphView(container, options);
  current.templates = templates;
  return current;
}

/** Registers a shape for the default instance, or for every view before `init`. */
export function registerShape(name: string, definition: ShapeDefinition): void {
  if (current) current.registerShape(name, definition);
  else GraphView.registerShape(name, definition);
}

export const parse = (data: GraphData) => instance().parse(data);
export const load = (viewId: Id) => instance().load(viewId);
export const serialize = () => instance().serialize();
export const render = () => instance().render();
export const resize = () => instance().resize();
export const destroy = () => {
  instance().destroy();
  current = undefined;
};
export const setControls = (controls: boolean | ControlsOptions) => instance().setControls(controls);
export const getShapes = () => instance().getShapes();
export const setDetourKey = (key: DetourKey) => instance().setDetourKey(key);
export const getDetourKey = () => instance().getDetourKey();
export const setLayout = (layout: LayoutRef | null, nodeId?: Id, options?: { children?: boolean }) => instance().setLayout(layout, nodeId, options);
export const resetLayout = (nodeId?: Id) => instance().resetLayout(nodeId);
export const freezeLayout = (nodeId?: Id) => instance().freezeLayout(nodeId);
export const addNode = (data: NodeData, options?: { parent?: Id | null; index?: number }) => instance().addNode(data, options);
export const updateNode = (id: Id, patch: NodePatchData) => instance().updateNode(id, patch);
export const moveNode = (id: Id, move: { offset?: Point; position?: Point }) => instance().moveNode(id, move);
export const moveNodes = (moves: { id: Id; offset?: Point | null; position?: Point | null }[]) => instance().moveNodes(moves);
export const reparentNode = (id: Id, parent: Id | null, index?: number) => instance().reparentNode(id, parent, index);
export const moveNodeInOrder = (id: Id, index: number) => instance().moveNodeInOrder(id, index);
export const removeNode = (id: Id, options?: { children?: "remove" | "lift" }) => instance().removeNode(id, options);
export const addEdge = (edge: EdgeData) => instance().addEdge(edge);
export const updateEdge = (id: Id, patch: EdgePatchData) => instance().updateEdge(id, patch);
export const removeEdge = (id: Id) => instance().removeEdge(id);
export const collapse = (id: Id) => instance().collapse(id);
export const expand = (id: Id) => instance().expand(id);
export const toggle = (id: Id) => instance().toggle(id);
export const expandAll = () => instance().expandAll();
export const collapseToDepth = (depth: number) => instance().collapseToDepth(depth);
export const setNodeDraggable = (id: Id, draggable: boolean) => instance().setNodeDraggable(id, draggable);
export const updateView = (patch: Parameters<GraphView["updateView"]>[0]) => instance().updateView(patch);
export const setLayerVisible = (layer: string, visible: boolean) => instance().setLayerVisible(layer, visible);
export const getLayers = () => instance().getLayers();
export const openMenu = (target: { node_id: Id } | { edge_id: Id } | "view", point?: Point) => instance().openMenu(target, point);
export const closeMenu = () => instance().closeMenu();
export const startRename = (nodeId: Id) => instance().startRename(nodeId);
export const startLink = (nodeId: Id, layer?: string) => instance().startLink(nodeId, layer);
export const fit = (padding?: number) => instance().fit(padding);
export const zoomTo = (zoom: number, point?: Point) => instance().zoomTo(zoom, point);
export const zoomIn = () => instance().zoomIn();
export const zoomOut = () => instance().zoomOut();
export const centerOn = (nodeId: Id) => instance().centerOn(nodeId);
export const getViewport = () => instance().getViewport();
export const setViewport = (state: Partial<ViewportState>) => instance().setViewport(state);
export const getNodeBox = (id: Id) => instance().getNodeBox(id);
export const getNode = (id: Id) => instance().getNode(id);
export const getEdge = (id: Id) => instance().getEdge(id);
export const getView = () => instance().getView();
export const getEdgeStyle = (id: Id) => instance().getEdgeStyle(id);
export const getTreeEdgeStyle = (childId: Id) => instance().getTreeEdgeStyle(childId);
export const getNodeShape = (id: Id) => instance().getNodeShape(id);
export const targetAt = (x: number, y: number) => instance().targetAt(x, y);
export const highlightTarget = (target: DropTarget | null) => instance().highlightTarget(target);
export const select = (id: Id, add?: boolean) => instance().select(id, add);
export const selectEdge = (id: Id, add?: boolean) => instance().selectEdge(id, add);
export const unselect = (id: Id) => instance().unselect(id);
export const unselectEdge = (id: Id) => instance().unselectEdge(id);
export const clearSelection = () => instance().clearSelection();
export const getSelectedNodes = () => instance().getSelectedNodes();
export const getSelectedEdges = () => instance().getSelectedEdges();
export const selectTreeEdge = (childId: Id, add?: boolean) => instance().selectTreeEdge(childId, add);
export const unselectTreeEdge = (childId: Id) => instance().unselectTreeEdge(childId);
export const getSelectedTreeEdges = () => instance().getSelectedTreeEdges();
export const isDragging = () => instance().isDragging();
export const toSVG = () => instance().toSVG();
export const whenSaved = () => instance().whenSaved();
export const on = <K extends keyof GraphEvents>(name: K, handler: (event: GraphEvents[K]) => void) => instance().on(name, handler);
export const attachEvent = <K extends GraphEventName>(name: K, handler: GraphHandlers[K]) => instance().attachEvent(name, handler);
export const detachEvent = (eventId: number) => instance().detachEvent(eventId);
