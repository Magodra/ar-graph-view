/**
 * Blocks and nesting. The root block holds the top-level nodes and is laid
 * out by `view.layout`; a node with its own `layout` starts a sub-block for
 * its descendants. Blocks are laid out inside out: a sub-block's bounding box
 * becomes its root's box in the outer block. See CLAUDE.md, "Nesting".
 */
import type { GraphModel } from "../model";
import { blockLinks } from "../layers";
import type { Id, Point, Rect } from "../types";
import { layoutActivity, type ActivityLink } from "./activity";
import { layoutHierarchy, type TreeInfo } from "./hierarchy";
import type { Item } from "./item";
import { layoutManual } from "./manual";
import { layoutNetwork } from "./network";
import { usesOffsets, type Layout } from "./options";

export interface Block {
  /** Index in `BlockTree.all`; 0 is the root block. */
  index: number;
  /** The node that starts the block; null for the root block. */
  root: Id | null;
  layout: Layout;
  /** Nodes placed by this block, in data order (not the root). */
  members: Id[];
  subs: Block[];
  parent: Block | null;
}

export interface BlockTree {
  root: Block;
  all: Block[];
  /** The block each visible node is a member of. */
  owner: Map<Id, Block>;
  /** The block a node starts. */
  own: Map<Id, Block>;
}

export interface NodeSize {
  width: number;
  height: number;
  /** Space the outside labels take around the frame. */
  margins: { top: number; right: number; bottom: number; left: number };
}

export interface GraphLayout {
  tree: BlockTree;
  /** Frame centers, in graph coordinates. */
  centers: Map<Id, Point>;
  /** Frame centers in the coordinates of the node's owner block (relative to its root's center; graph coordinates for the root block). */
  local: Map<Id, Point>;
  /** How hierarchy parents arrange their children. */
  treeInfo: Map<Id, TreeInfo & { routing: Layout["routing"] }>;
  /** Bounding box of everything (frames and labels). */
  bounds: Rect;
  /** Activity network links that go forward, by `linkKey(from, to)`: where they turn, and their corridors. */
  activityLinks: Map<string, ActivityLink>;
}

export function buildBlocks(model: GraphModel): BlockTree {
  const all: Block[] = [];
  const owner = new Map<Id, Block>();
  const own = new Map<Id, Block>();
  const make = (root: Id | null, layout: Layout, parent: Block | null): Block => {
    const block: Block = { index: all.length, root, layout, members: [], subs: [], parent };
    all.push(block);
    parent?.subs.push(block);
    return block;
  };
  const root = make(null, model.rootLayout, null);
  const visit = (id: Id, block: Block) => {
    block.members.push(id);
    owner.set(id, block);
    const node = model.byId.get(id)!;
    if (node.collapsed) return;
    const layout = model.nodeLayouts.get(id);
    const inner = layout ? make(id, layout, block) : block;
    if (layout) own.set(id, inner);
    for (const child of model.children(id)) visit(child.id, inner);
  };
  for (const top of model.children(null)) visit(top.id, root);
  return { root, all, owner, own };
}

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

export function layoutGraph(model: GraphModel, sizes: Map<Id, NodeSize>, labelsInLayout = true): GraphLayout {
  const tree = buildBlocks(model);
  const local = new Map<Id, Point>();
  const treeInfo: GraphLayout["treeInfo"] = new Map();
  const activityLinks = new Map<string, ActivityLink>();

  const simple = (id: Id): Item => {
    const size = sizes.get(id) ?? { width: 40, height: 32, margins: ZERO };
    const m = labelsInLayout ? size.margins : ZERO;
    return { id, width: m.left + size.width + m.right, height: m.top + size.height + m.bottom, ax: m.left + size.width / 2, ay: m.top + size.height / 2, children: [] };
  };

  const layoutBlock = (block: Block): { pos: Map<Id, Point>; bbox: Rect } => {
    const items = new Map<Id, Item>();
    if (block.root !== null) items.set(block.root, { ...simple(block.root), fixed: { x: 0, y: 0 } });
    const subs = new Map<Id, Map<Id, Point>>();
    for (const id of block.members) {
      const sub = tree.own.get(id);
      if (sub) {
        const r = layoutBlock(sub);
        subs.set(id, r.pos);
        items.set(id, { id, width: r.bbox.width, height: r.bbox.height, ax: -r.bbox.x, ay: -r.bbox.y, children: [] });
      } else {
        items.set(id, simple(id));
      }
    }
    for (const [id, item] of items) {
      item.children = model.children(id).map((c) => c.id).filter((c) => tree.owner.get(c) === block);
      const arrange = model.byId.get(id)?.arrange;
      if (arrange) item.arrange = arrange;
      if (model.byId.get(id)?.assistant) item.assistant = true;
    }
    const strict = block.layout.strict;
    const type = block.layout.type;
    if (!usesOffsets(type) && !strict) {
      for (const id of block.members) {
        const position = model.byId.get(id)?.position;
        if (position) items.get(id)!.fixed = position;
      }
    }

    let centers: Map<Id, Point>;
    if (type === "hierarchy") {
      const roots = [...items.keys()].filter((id) => {
        const parent = model.byId.get(id)?.parent;
        return id === block.root || parent === undefined || !items.has(parent);
      });
      const result = layoutHierarchy(items, roots, block.layout);
      centers = result.centers;
      for (const [id, info] of result.info) treeInfo.set(id, { ...info, routing: block.layout.routing });
    } else if (type === "activity_network") {
      const result = layoutActivity([...items.values()], blockLinks(model, tree, block, new Set(items.keys())), block.layout);
      centers = result.centers;
      for (const [key, link] of result.links) activityLinks.set(key, link);
    } else {
      const list = [...items.values()];
      centers =
        type === "network"
          ? layoutNetwork(list, blockLinks(model, tree, block, new Set(items.keys())), block.layout).centers
          : layoutManual(list).centers;
    }
    if (usesOffsets(type) && !strict) {
      // User moves: a node's offset carries its subtree within the block.
      const moved = new Map<Id, Point>();
      for (const id of block.members) {
        let dx = 0;
        let dy = 0;
        let current: Id | undefined = id;
        while (current !== undefined && current !== block.root && items.has(current)) {
          const offset = model.byId.get(current)?.offset;
          if (offset) {
            dx += offset.x;
            dy += offset.y;
          }
          current = model.byId.get(current)?.parent;
        }
        if (dx || dy) {
          const c = centers.get(id)!;
          moved.set(id, { x: c.x + dx, y: c.y + dy });
        }
      }
      for (const [id, p] of moved) centers.set(id, p);
    }

    // Sub-blocks are relative to their root's center.
    if (block.root !== null) {
      const r = centers.get(block.root)!;
      if (r.x || r.y) for (const [id, p] of centers) centers.set(id, { x: p.x - r.x, y: p.y - r.y });
    }
    for (const id of block.members) local.set(id, centers.get(id)!);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [id, item] of items) {
      const c = centers.get(id)!;
      minX = Math.min(minX, c.x - item.ax);
      minY = Math.min(minY, c.y - item.ay);
      maxX = Math.max(maxX, c.x - item.ax + item.width);
      maxY = Math.max(maxY, c.y - item.ay + item.height);
    }
    const pos = new Map(centers);
    for (const [id, sub] of subs) {
      const base = centers.get(id)!;
      for (const [inner, p] of sub) if (inner !== id) pos.set(inner, { x: base.x + p.x, y: base.y + p.y });
    }
    const bbox = items.size ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : { x: 0, y: 0, width: 0, height: 0 };
    return { pos, bbox };
  };

  const { pos, bbox } = layoutBlock(tree.root);
  return { tree, centers: pos, local, treeInfo, bounds: bbox, activityLinks };
}

/** The node whose block moves when the user drags `id`: climbs out of strict blocks. Null in a strict root block. */
export function dragUnit(tree: BlockTree, id: Id): Id | null {
  let current = id;
  for (;;) {
    const block = tree.owner.get(current);
    if (!block) return null;
    if (!block.layout.strict) return current;
    if (block.root === null) return null;
    current = block.root;
  }
}
