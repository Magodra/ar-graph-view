/**
 * Link layers: which edges are shown, and which pull in a network block.
 * An edge is decided by the nearest block that holds both of its ends.
 */
import type { Block, BlockTree } from "./layout/index";
import { TREE_LAYER, type GraphModel } from "./model";
import type { Id } from "./types";

/** The blocks around a node, innermost first: the block it is root of (if any), then the block it is a member of, and outwards. */
function chain(tree: BlockTree, id: Id): Block[] {
  const out: Block[] = [];
  const own = tree.own.get(id);
  if (own) out.push(own);
  let block: Block | null = tree.owner.get(id) ?? null;
  while (block) {
    out.push(block);
    block = block.parent;
  }
  return out;
}

/** The nearest block holding both nodes. */
export function commonBlock(tree: BlockTree, a: Id, b: Id): Block {
  const other = new Set(chain(tree, b));
  return chain(tree, a).find((block) => other.has(block)) ?? tree.root;
}

/** Whether a layer is shown in a block. */
export function layerShown(model: GraphModel, layer: string, block: Block): boolean {
  const l = model.layers.get(layer);
  return !!l && l.visible && l.layouts.includes(block.layout.type);
}

/** The layers whose links pull in a block (its layout's `links`, or every layer shown there). */
export function pullingLayers(model: GraphModel, block: Block): Set<string> {
  if (block.layout.links) return new Set(block.layout.links);
  return new Set([...model.layers.keys()].filter((name) => layerShown(model, name, block)));
}

/** The item in `block` that holds a node: the member it is, or is inside of; null if it's outside the block. */
export function itemIn(model: GraphModel, tree: BlockTree, block: Block, id: Id): Id | null {
  let current: Id | undefined = tree.owner.has(id) ? id : model.visibleAncestor(id);
  while (current !== undefined) {
    if (current === block.root || tree.owner.get(current) === block) return current;
    current = model.byId.get(current)?.parent;
  }
  return null;
}

/** The links that pull in a block (or order it, in an activity network), as pairs of its items: from, to. */
export function blockLinks(model: GraphModel, tree: BlockTree, block: Block, items: Set<Id>): [Id, Id][] {
  const pulling = pullingLayers(model, block);
  const links: [Id, Id][] = [];
  const seen = new Set<string>();
  const add = (a: Id | null, b: Id | null) => {
    if (a === null || b === null || a === b || !items.has(a) || !items.has(b)) return;
    const key = JSON.stringify([a, b]);
    if (seen.has(key)) return;
    seen.add(key);
    links.push([a, b]);
  };
  if (pulling.has(TREE_LAYER)) {
    for (const id of block.members) {
      const parent = model.byId.get(id)?.parent;
      if (parent !== undefined) add(parent, id);
    }
  }
  for (const edge of model.edges) {
    if (!pulling.has(model.layerOf(edge))) continue;
    add(itemIn(model, tree, block, edge.from), itemIn(model, tree, block, edge.to));
  }
  return links;
}
