/**
 * Optional React wrapper: `import { Graph } from "ar-graph-view/react"`.
 *
 * A thin component around `GraphView`: creates the view on mount and destroys
 * it on unmount, `parse()`s `data` when the prop changes (by identity), or
 * `load()`s `viewId` with `apiUrl`, and passes every event to an `on...` prop.
 * The `ref` is the `GraphView`. Written with `createElement`, so the library
 * needs no JSX setup. React is an optional peer dependency.
 */
import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { GraphView, type ControlsOptions, type DetourKey, type GraphData, type GraphEvents, type GraphHandlers, type GraphOptions, type GraphTemplates, type Id } from "./index";

/** `node_moved` → `NodeMoved`. */
type Pascal<S extends string> = S extends `${infer Head}_${infer Tail}` ? `${Capitalize<Head>}${Pascal<Tail>}` : Capitalize<S>;

export type GraphEventProps = {
  [K in keyof GraphEvents as `on${Pascal<K>}`]?: (event: GraphEvents[K]) => void;
};

export type GraphHandlerProps = {
  [K in keyof GraphHandlers]?: (...args: Parameters<GraphHandlers[K]>) => void;
};

export interface GraphProps extends GraphEventProps, GraphHandlerProps {
  /** The data to show. Parsed when the component mounts and whenever this changes (by identity). */
  data?: GraphData;
  /** With `apiUrl`: the view to load with `GET /views/{viewId}`. */
  viewId?: Id;
  /** Base URL of the REST backend. Changing it creates a new view. */
  apiUrl?: string;
  /** Replacement for `fetch`. Changing it creates a new view. */
  fetch?: typeof fetch;
  /** Templates (`view.templates`). Changing the object redraws, so keep it stable. */
  templates?: GraphTemplates;
  /** The built-in menu and buttons. */
  controls?: boolean | ControlsOptions;
  /** Wheel behavior. Changing it creates a new view. */
  wheel?: GraphOptions["wheel"];
  /** The key that pulls a detour out of an elbow edge's segment (`detour_key`, default `shift`). */
  detourKey?: DetourKey;
  /** Data for nodes the built-in menu creates. */
  newNode?: GraphOptions["new_node"];
  /** Called when `data` is invalid or `viewId` can't be loaded. Without it, the error is thrown or logged. */
  onError?: (error: unknown) => void;
  className?: string;
  style?: CSSProperties;
}

const EVENT_PROPS = {
  node_added: "onNodeAdded",
  node_updated: "onNodeUpdated",
  node_moved: "onNodeMoved",
  nodes_moved: "onNodesMoved",
  node_reparented: "onNodeReparented",
  node_reordered: "onNodeReordered",
  node_removed: "onNodeRemoved",
  node_collapsed: "onNodeCollapsed",
  node_expanded: "onNodeExpanded",
  nodes_collapsed: "onNodesCollapsed",
  node_draggable_changed: "onNodeDraggableChanged",
  edge_added: "onEdgeAdded",
  edge_updated: "onEdgeUpdated",
  edge_removed: "onEdgeRemoved",
  layer_changed: "onLayerChanged",
  view_updated: "onViewUpdated",
  layout_changed: "onLayoutChanged",
  layout_reset: "onLayoutReset",
  layout_frozen: "onLayoutFrozen",
  viewport_changed: "onViewportChanged",
  dragging_started: "onDraggingStarted",
  dragging_ended: "onDraggingEnded",
  save_failed: "onSaveFailed",
} as const satisfies { [K in keyof GraphEvents]: `on${Pascal<K>}` };

const HANDLER_PROPS = ["onNodeClick", "onNodeDblClick", "onEdgeClick", "onBackgroundClick", "onNodeSelected", "onEdgeSelected", "onTreeEdgeClick", "onTreeEdgeSelected"] as const satisfies readonly (keyof GraphHandlers)[];

export const Graph = forwardRef<GraphView | null, GraphProps>(function Graph(props, ref) {
  const { data, viewId, apiUrl, fetch: fetchImpl, controls = false, templates, wheel, detourKey = "shift", className, style } = props;
  const container = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<GraphView | null>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useImperativeHandle<GraphView | null, GraphView | null>(ref, () => view, [view]);

  useEffect(() => {
    const created = new GraphView(container.current!, {
      api_url: apiUrl,
      fetch: fetchImpl,
      wheel,
      new_node: (context) => latest.current.newNode?.(context),
    });
    for (const [name, prop] of Object.entries(EVENT_PROPS) as [keyof GraphEvents, keyof GraphEventProps][]) {
      created.on(name, (event) => (latest.current[prop] as ((e: unknown) => void) | undefined)?.(event));
    }
    for (const prop of HANDLER_PROPS) {
      created.attachEvent(prop, (...args: unknown[]) => (latest.current[prop] as ((...a: unknown[]) => void) | undefined)?.(...args));
    }
    setView(created);
    return () => {
      created.destroy();
      setView(null);
    };
  }, [apiUrl, fetchImpl, wheel]);

  useEffect(() => {
    view?.setControls(controls);
  }, [view, controls]);

  useEffect(() => {
    view?.setDetourKey(detourKey);
  }, [view, detourKey]);

  useEffect(() => {
    if (!view) return;
    view.templates = templates ?? { bodies: {} };
    view.render();
  }, [view, templates]);

  useEffect(() => {
    if (!view || data === undefined) return;
    try {
      view.parse(data);
    } catch (error) {
      if (latest.current.onError) latest.current.onError(error);
      else throw error;
    }
  }, [view, data]);

  useEffect(() => {
    if (!view || viewId === undefined || !apiUrl) return;
    view.load(viewId).catch((error: unknown) => {
      if (latest.current.onError) latest.current.onError(error);
      else console.error(error);
    });
  }, [view, viewId, apiUrl]);

  return createElement("div", { ref: container, className, style });
});
