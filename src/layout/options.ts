/**
 * Layout references (preset, type, named layout or object) resolved into a
 * full, validated `Layout` with defaults. See CLAUDE.md, "Layouts".
 */
import type { Arrangement, Direction, LayoutData, LayoutType, Routing } from "../types";

export interface LevelOptions {
  children: Arrangement;
  leaves: Arrangement;
  columns: number;
  indent: number;
  align: "center" | "start";
  levelGap: number;
  siblingGap: number;
  subtreeGap: number;
}

export interface Layout extends LevelOptions {
  type: LayoutType;
  strict: boolean;
  direction: Direction;
  /** Options from a depth down, sorted by depth. */
  belowLevel: [number, Partial<LevelOptions>][];
  routing: Routing;
  linkDistance: number;
  repulsion: number;
  iterations: number;
  seed: number;
  freeze: "on_drag" | "never";
  links: string[] | null;
}

export const PRESETS: Record<string, LayoutData> = {
  tree: { type: "hierarchy", direction: "down", children: "row" },
  org: { type: "hierarchy", direction: "down", children: "row", leaves: "column" },
  wbs: { type: "hierarchy", direction: "down", children: "row", below_level: { 1: { children: "column", leaves: "column" } } },
  list: { type: "hierarchy", direction: "down", children: "column", indent: 24 },
  grid: { type: "hierarchy", direction: "down", children: "grid", columns: 3 },
  network: { type: "network" },
  manual: { type: "manual" },
  activity_network: { type: "activity_network" },
};

export const LAYOUT_TYPES: readonly LayoutType[] = ["hierarchy", "network", "manual", "activity_network"];

/** Layout types where a user move is stored as an `offset` from the layout's place (the others store a `position`). */
export const usesOffsets = (type: LayoutType): boolean => type === "hierarchy" || type === "activity_network";
const DIRECTIONS: readonly Direction[] = ["down", "up", "right", "left"];
export const ARRANGEMENTS: readonly Arrangement[] = ["row", "column", "grid", "both", "left", "right"];
const ROUTINGS: readonly Routing[] = ["straight", "orthogonal", "curved"];

export class LayoutError extends Error {}

const KNOWN = new Set([
  "type", "preset", "extends", "strict", "direction", "children", "leaves", "below_level", "columns", "indent", "align",
  "level_gap", "sibling_gap", "subtree_gap", "routing", "link_distance", "repulsion", "iterations", "seed", "freeze", "links",
]);
const LEVEL_KEYS = new Set(["children", "leaves", "columns", "indent", "align", "level_gap", "sibling_gap", "subtree_gap"]);

function check(data: LayoutData, where: string, keys: Set<string>): void {
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new LayoutError(`${where}: a layout must be a name or an object`);
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (!keys.has(key)) throw new LayoutError(`${where}: unknown layout option "${key}"`);
    const bad = (expected: string) => new LayoutError(`${where}: "${key}" must be ${expected}`);
    switch (key) {
      case "type":
        if (!LAYOUT_TYPES.includes(value as LayoutType)) throw new LayoutError(`${where}: unknown layout type "${String(value)}"`);
        break;
      case "preset":
      case "extends":
        if (typeof value !== "string") throw bad("a name");
        break;
      case "strict":
        if (typeof value !== "boolean") throw bad("true or false");
        break;
      case "direction":
        if (!DIRECTIONS.includes(value as Direction)) throw bad(DIRECTIONS.join(", "));
        break;
      case "children":
      case "leaves":
        if (!ARRANGEMENTS.includes(value as Arrangement)) throw bad(ARRANGEMENTS.join(", "));
        break;
      case "align":
        if (value !== "center" && value !== "start") throw bad('"center" or "start"');
        break;
      case "routing":
        if (!ROUTINGS.includes(value as Routing)) throw bad(ROUTINGS.join(", "));
        break;
      case "freeze":
        if (value !== "on_drag" && value !== "never") throw bad('"on_drag" or "never"');
        break;
      case "links":
        if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw bad("a list of layer names");
        break;
      case "columns":
      case "iterations":
        if (typeof value !== "number" || !Number.isInteger(value) || value < (key === "columns" ? 1 : 0)) throw bad("a whole number");
        break;
      case "seed":
        if (typeof value !== "number" || !Number.isInteger(value)) throw bad("a whole number");
        break;
      case "below_level":
        if (value === null || typeof value !== "object" || Array.isArray(value)) throw bad("an object of depths");
        for (const [depth, opts] of Object.entries(value as Record<string, LayoutData>)) {
          if (!/^\d+$/.test(depth)) throw new LayoutError(`${where}: below_level keys must be depths (0, 1, 2, ...)`);
          check(opts, `${where}: below_level ${depth}`, LEVEL_KEYS);
        }
        break;
      default:
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw bad("a non-negative number");
    }
  }
}

/**
 * Resolves a layout reference to its data (presets and named layouts merged),
 * then to a full `Layout`. `root`: the view's layout, which isn't strict by default.
 */
export function resolveLayout(ref: unknown, named: Record<string, LayoutData>, root: boolean, where = "layout"): Layout {
  const data = resolveData(ref, named, where, []);
  return toLayout(data, root);
}

function resolveData(ref: unknown, named: Record<string, LayoutData>, where: string, seen: string[]): LayoutData {
  if (typeof ref === "string") {
    if (seen.includes(ref)) throw new LayoutError(`${where}: layout "${ref}" refers to itself`);
    if (Object.hasOwn(named, ref)) return resolveData(named[ref], named, where, [...seen, ref]);
    if (PRESETS[ref]) return PRESETS[ref];
    if (LAYOUT_TYPES.includes(ref as LayoutType)) return { type: ref as LayoutType };
    throw new LayoutError(`${where}: unknown layout "${ref}"`);
  }
  check(ref as LayoutData, where, KNOWN);
  const data = ref as LayoutData;
  const baseName = data.preset ?? data.extends;
  const base = baseName ? resolveData(baseName, named, where, seen) : {};
  const { preset: _p, extends: _e, ...rest } = data;
  const merged: LayoutData = { ...base, ...rest };
  if (base.below_level || rest.below_level) merged.below_level = { ...base.below_level, ...rest.below_level };
  return merged;
}

const level = (d: LayoutData): Partial<LevelOptions> => {
  const out: Partial<LevelOptions> = {};
  if (d.children) out.children = d.children;
  if (d.leaves) out.leaves = d.leaves;
  if (d.columns !== undefined) out.columns = d.columns;
  if (d.indent !== undefined) out.indent = d.indent;
  if (d.align) out.align = d.align;
  if (d.level_gap !== undefined) out.levelGap = d.level_gap;
  if (d.sibling_gap !== undefined) out.siblingGap = d.sibling_gap;
  if (d.subtree_gap !== undefined) out.subtreeGap = d.subtree_gap;
  return out;
};

function toLayout(d: LayoutData, root: boolean): Layout {
  const type = d.type ?? "hierarchy";
  const children = d.children ?? "row";
  return {
    type,
    strict: d.strict ?? !root,
    direction: d.direction ?? (type === "activity_network" ? "right" : "down"),
    children,
    leaves: d.leaves ?? children,
    columns: d.columns ?? 2,
    indent: d.indent ?? 24,
    align: d.align ?? "center",
    levelGap: d.level_gap ?? 48,
    siblingGap: d.sibling_gap ?? 16,
    subtreeGap: d.subtree_gap ?? 32,
    belowLevel: Object.entries(d.below_level ?? {})
      .map(([depth, opts]) => [Number(depth), level(opts)] as [number, Partial<LevelOptions>])
      .sort((a, b) => a[0] - b[0]),
    routing: d.routing ?? (type === "hierarchy" || type === "activity_network" ? "orthogonal" : "straight"),
    linkDistance: d.link_distance ?? 120,
    repulsion: d.repulsion ?? 1,
    iterations: d.iterations ?? 300,
    seed: d.seed ?? 1,
    freeze: d.freeze ?? "on_drag",
    links: d.links ?? null,
  };
}

/** The level options at a depth: the base options with every `below_level` entry at or above that depth applied. */
export function levelOptions(layout: Layout, depth: number): LevelOptions {
  let out: LevelOptions = layout;
  for (const [from, opts] of layout.belowLevel) {
    if (from > depth) break;
    out = { ...out, ...opts };
    // A level that sets `children` without `leaves` uses it for leaves too.
    if (opts.children && !opts.leaves) out.leaves = opts.children;
  }
  return out;
}
