/**
 * Styles: named (`styles.nodes`, `styles.edges`) or inline properties, merged
 * left to right, and turned into CSS custom properties on the element so the
 * stylesheet, the SVG frame and the host's CSS read the same values.
 */
import { LABEL_POSITIONS, type Labels, type StyleProps, type StyleRef } from "./types";
import type { ShapeRegistry } from "./shapes";

type PropKind = "number" | "string" | "boolean" | "color" | "labels" | "shape" | "dash" | "routing" | "arrow" | "overflow";

export const NODE_PROPS: Record<string, PropKind> = {
  shape: "shape",
  width: "number",
  height: "number",
  min_width: "number",
  min_height: "number",
  max_width: "number",
  padding: "number",
  radius: "number",
  corner: "number",
  fill: "color",
  stroke: "color",
  stroke_width: "number",
  dash: "dash",
  shadow: "boolean",
  color: "color",
  font_size: "number",
  template: "string",
  labels: "labels",
  label_gap: "number",
  overflow: "overflow",
  class: "string",
};

export const EDGE_PROPS: Record<string, PropKind> = {
  stroke: "color",
  stroke_width: "number",
  dash: "dash",
  routing: "routing",
  source_arrow: "arrow",
  target_arrow: "arrow",
  class: "string",
};

export const ROUTINGS = ["straight", "orthogonal", "curved"] as const;
export const ARROWS = ["none", "arrow", "open", "diamond", "open_diamond", "circle", "bar"] as const;

export class StyleError extends Error {}

const isColor = (value: string): boolean => {
  if (typeof CSS !== "undefined" && typeof CSS.supports === "function") return CSS.supports("color", value);
  return value.trim() !== "";
};

/** Checks one style object; throws a `StyleError` naming the bad property. */
export function validateStyle(style: StyleProps, kind: "node" | "edge", shapes: ShapeRegistry, where: string): void {
  if (style === null || typeof style !== "object" || Array.isArray(style)) throw new StyleError(`${where}: a style must be an object`);
  const props = kind === "node" ? NODE_PROPS : EDGE_PROPS;
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined) continue;
    const propKind = props[key];
    if (!propKind) {
      const optionType = kind === "node" ? shapes.optionType(key) : undefined;
      if (!optionType) throw new StyleError(`${where}: unknown style property "${key}"`);
      if (typeof value !== optionType) throw new StyleError(`${where}: shape option "${key}" must be a ${optionType}`);
      continue;
    }
    const bad = (expected: string) => new StyleError(`${where}: "${key}" must be ${expected}`);
    switch (propKind) {
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw bad("a non-negative number");
        break;
      case "string":
        if (typeof value !== "string") throw bad("a string");
        break;
      case "boolean":
        if (typeof value !== "boolean") throw bad("true or false");
        break;
      case "color":
        if (typeof value !== "string" || !isColor(value)) throw bad("a CSS color");
        break;
      case "shape":
        if (typeof value !== "string" || !shapes.has(value)) throw new StyleError(`${where}: unknown shape ${JSON.stringify(value)}`);
        break;
      case "dash":
        if (typeof value !== "string" || !/^(solid|dashed|dotted|[\d.]+([ ,]+[\d.]+)*)$/.test(value.trim())) throw bad('"solid", "dashed", "dotted" or a dash array');
        break;
      case "routing":
        if (!(ROUTINGS as readonly unknown[]).includes(value)) throw bad(ROUTINGS.join(", "));
        break;
      case "arrow":
        if (!(ARROWS as readonly unknown[]).includes(value)) throw bad(ARROWS.join(", "));
        break;
      case "overflow":
        if (value !== "hidden" && value !== "visible") throw bad('"hidden" or "visible"');
        break;
      case "labels":
        validateLabels(value, `${where}: labels`);
        break;
    }
  }
}

export function validateLabels(labels: unknown, where: string): asserts labels is Labels {
  if (labels === null || typeof labels !== "object" || Array.isArray(labels)) throw new StyleError(`${where} must be an object`);
  for (const [key, value] of Object.entries(labels)) {
    if (!(LABEL_POSITIONS as readonly string[]).includes(key)) throw new StyleError(`${where}: unknown label position "${key}"`);
    if (value !== null && typeof value !== "string") throw new StyleError(`${where}: "${key}" must be a template string or null`);
  }
}

/** Flattens a style reference into the list of style objects it names, in order. */
export function styleParts(ref: StyleRef | undefined | null, named: Record<string, StyleProps>, where: string): StyleProps[] {
  if (ref === undefined || ref === null) return [];
  const list = Array.isArray(ref) ? ref : [ref];
  return list.map((part) => {
    if (typeof part === "string") {
      const style = named[part];
      if (!style) throw new StyleError(`${where}: unknown style "${part}"`);
      return style;
    }
    return part;
  });
}

/** Merges style objects left to right; `labels` merge per position. */
export function mergeStyles(parts: StyleProps[]): StyleProps {
  const out: StyleProps = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (value === undefined) continue;
      if (key === "labels" && value && typeof value === "object") {
        out.labels = { ...(out.labels as Labels | undefined), ...(value as Labels) };
      } else if (key === "class" && typeof value === "string" && typeof out.class === "string") {
        out.class = `${out.class} ${value}`;
      } else {
        out[key] = value;
      }
    }
  }
  return out;
}

/** An SVG dash array for a `dash` value, or undefined for solid. */
export function dashArray(dash: unknown, strokeWidth = 1): string | undefined {
  if (typeof dash !== "string" || dash === "solid") return undefined;
  if (dash === "dashed") return `${6 * Math.max(1, strokeWidth / 1.5)} ${4 * Math.max(1, strokeWidth / 1.5)}`;
  if (dash === "dotted") return `${Math.max(1, strokeWidth)} ${3 * Math.max(1, strokeWidth)}`;
  return dash.replace(/,/g, " ");
}

/** The custom properties a node style sets on `.grv-node`. */
export function nodeStyleVars(style: StyleProps): Record<string, string> {
  const vars: Record<string, string> = {};
  if (typeof style.shape === "string") vars["--grv-shape"] = style.shape;
  if (typeof style.fill === "string") vars["--grv-node-fill"] = style.fill;
  if (typeof style.stroke === "string") vars["--grv-node-stroke"] = style.stroke;
  if (typeof style.stroke_width === "number") vars["--grv-node-stroke-width"] = `${style.stroke_width}px`;
  const dash = dashArray(style.dash, typeof style.stroke_width === "number" ? style.stroke_width : 1);
  if (style.dash !== undefined) vars["--grv-node-dash"] = dash ?? "none";
  if (typeof style.color === "string") vars["--grv-node-color"] = style.color;
  if (typeof style.font_size === "number") vars["--grv-node-font-size"] = `${style.font_size}px`;
  if (typeof style.label_gap === "number") vars["--grv-label-gap"] = `${style.label_gap}px`;
  if (style.shadow === true) vars["--grv-node-shadow"] = "drop-shadow(0 1px 3px rgb(0 0 0 / 0.25))";
  return vars;
}

/** The custom properties an edge style sets on `.grv-edge`. */
export function edgeStyleVars(style: StyleProps): Record<string, string> {
  const vars: Record<string, string> = {};
  if (typeof style.stroke === "string") vars["--grv-edge-stroke"] = style.stroke;
  if (typeof style.stroke_width === "number") vars["--grv-edge-stroke-width"] = `${style.stroke_width}px`;
  return vars;
}
