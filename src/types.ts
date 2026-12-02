/**
 * The public data format: what `parse()` takes, `serialize()` returns and the
 * REST API exchanges. snake_case throughout. See CLAUDE.md, "Data format".
 */

export type Id = string | number;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const LABEL_POSITIONS = ["top_left", "top", "top_right", "left", "right", "bottom_left", "bottom", "bottom_right"] as const;
export type LabelPosition = (typeof LABEL_POSITIONS)[number];

/** Template strings outside the frame; `null` removes one. */
export type Labels = Partial<Record<LabelPosition, string | null>>;

/** Style properties of a node or an edge (see CLAUDE.md, "Styles"), plus options of registered shapes. */
export type StyleProps = Record<string, unknown>;

/** A style name, inline style properties, or an array of both. */
export type StyleRef = string | StyleProps | (string | StyleProps)[];

export type LayoutType = "hierarchy" | "network" | "manual";
export type Direction = "down" | "up" | "right" | "left";
/** How a parent's children are placed. `both`, `left`, `right`: hanging from a line down from the parent (described for direction `down`). */
export type Arrangement = "row" | "column" | "grid" | "both" | "left" | "right";
export type Routing = "straight" | "orthogonal" | "curved";
export type ArrowKind = "none" | "arrow" | "open" | "diamond" | "open_diamond" | "circle" | "bar";

export interface LayoutData {
  type?: LayoutType;
  preset?: string;
  extends?: string;
  strict?: boolean;
  direction?: Direction;
  children?: Arrangement;
  leaves?: Arrangement;
  below_level?: Record<string, LayoutData>;
  columns?: number;
  indent?: number;
  align?: "center" | "start";
  level_gap?: number;
  sibling_gap?: number;
  subtree_gap?: number;
  routing?: Routing;
  link_distance?: number;
  repulsion?: number;
  iterations?: number;
  seed?: number;
  freeze?: "on_drag" | "never";
  links?: string[];
}

/** A preset, layout type or named layout, or a layout object. */
export type LayoutRef = string | LayoutData;

export interface ParentEdgeData {
  style?: StyleRef;
  text?: string;
}

export interface NodeData {
  id: Id;
  text?: string;
  parent?: Id;
  style?: StyleRef;
  template?: string;
  labels?: Labels;
  layout?: LayoutRef;
  /** Arrangement of this node's own children, overriding its block's layout (hierarchy blocks only). */
  arrange?: Arrangement;
  collapsed?: boolean;
  offset?: Point;
  position?: Point;
  draggable?: boolean;
  parent_edge?: ParentEdgeData;
  tooltip?: string;
  /** The host's own attributes: kept, serialized, readable from templates. */
  [key: string]: unknown;
}

export interface EdgeData {
  id: Id;
  from: Id;
  to: Id;
  layer?: string;
  text?: string;
  style?: StyleRef;
  tooltip?: string;
  [key: string]: unknown;
}

export interface LinkLayerData {
  text?: string;
  style?: StyleRef;
  visible?: boolean;
  layouts?: LayoutType[];
}

export interface ViewSettingsData {
  id?: Id;
  name?: string;
  layout?: LayoutRef;
  template?: string;
  labels?: Labels;
  node_style?: StyleRef;
  edge_style?: StyleRef;
  labels_in_layout?: boolean;
  collapsible?: boolean;
  reparent?: boolean;
  selection?: boolean;
  fit?: boolean;
  height?: number;
  zoom?: { min?: number; max?: number };
}

export interface GraphData {
  version?: number;
  view?: ViewSettingsData;
  styles?: { nodes?: Record<string, StyleProps>; edges?: Record<string, StyleProps> };
  templates?: Record<string, string>;
  layouts?: Record<string, LayoutData>;
  link_layers?: Record<string, LinkLayerData>;
  nodes: NodeData[];
  edges?: EdgeData[];
}

/** A node patch: only the fields that change; `null` clears an optional field or removes a custom attribute. */
export type NodePatchData = { [key: string]: unknown };
export type EdgePatchData = { [key: string]: unknown };

/** Where a drop from outside the view lands (`targetAt`). */
export interface DropTarget {
  node_id: Id | null;
  position: Point;
}
