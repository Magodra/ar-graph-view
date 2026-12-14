# CLAUDE.md - Graph view

## Purpose

A web-based graph component that other applications embed to display and edit graphs: hierarchies (work breakdown structures, organization charts, trees) and networks (dependencies, systems, relations).

**Status:** first version (0.1.0, unreleased). Everything in this file is built and tested, except what [Not built yet](#not-built-yet) lists. Items marked **TBD** are open decisions; ask before settling one.

The architecture follows the sibling project `ar-timeline-view` (`../ar-timeline-view`): same tooling, build outputs, conventions, event and REST patterns. When in doubt about a pattern this file doesn't spell out, do it the way the timeline view does.

## Commands

The setup is copied from `ar-timeline-view` (package.json scripts, tsconfig files, `.oxlintrc.json`, Vite configs).

| Task               | Command              | Runs |
|--------------------|----------------------|------|
| Install            | `npm install`        | |
| Dev server         | `npm run dev`        | `vite`, opens `/examples/index.html` |
| Build              | `npm run build`      | `vite build` (library mode), `vite build --config vite.react.config.ts` (React wrapper), `tsc` for type declarations, then `node scripts/export-examples.mjs`: the example images in `docs/images` (headless Chrome via Puppeteer, `toSVG()` of each page in its `EXPORTS`), as in the timeline. |
| Test               | `npm test`           | `vitest run` |
| Test (watch)       | `npm run test:watch` | `vitest` |
| Type-check and lint | `npm run lint`      | `tsc --noEmit`, then `oxlint --type-aware --deny-warnings` |
| Version             | `npm version <version>` | update-readme-version.mjs and git commit |

Run `npm run lint` and `npm test` before calling a change done.

## Architecture

- **Language:** TypeScript (strict mode). No runtime dependencies; React is an optional peer dependency, used only by `ar-graph-view/react`. Layout algorithms are written here, not taken from a graph library (ask before adding one).
- **Core:** framework-free library, usable from a plain `<script>` tag through a global `graph` object (a default instance) and as an ES module (`GraphView` class).
- **React wrapper:** `src/react.ts`, published as `ar-graph-view/react` (`dist/react.mjs`, ESM only). A thin `Graph` component, as the timeline's `Timeline`: creates a `GraphView` on mount and destroys it on unmount, `parse()`s `data` when the prop changes (by identity), `load()`s `viewId` with `apiUrl`, maps every event to an `on...` prop (`EVENT_PROPS`, checked against `GraphEvents` by `satisfies`), passes `templates` and `controls`, and exposes the view as its `ref`. Written with `createElement`, no JSX.
- **Build output:** `dist/graphview.js` (UMD, global `graph`), `dist/graphview.mjs` (ESM), `dist/graphview.css`, `dist/react.mjs`, `dist/types/`. Built with Vite in library mode from `src/lib.ts` (the library plus `styles.css`; the stylesheet is imported there, not in `index.ts`, so the declarations have no CSS import).
- **Pipeline:** every change runs **model → measure → layout → place → route**:
  1. **Model** (`model.ts`): validated data, the parent tree, layout blocks.
  2. **Measure** (`render.ts`): node elements are built (body template, outside labels) and measured, giving each node's frame size and its label margins.
  3. **Layout** (`layout/*.ts`): pure functions from sizes and the model to node positions. No DOM, so they are unit-tested directly.
  4. **Place** (`render.ts`): positions are written as CSS transforms.
  5. **Route** (`edges.ts`): edge paths, arrows and edge labels, from the placed frames.
- **Rendering:** a hybrid of HTML and SVG. Node bodies are HTML (templates produce HTML), each node's frame is a small inline SVG (so octagons and hexagons get real strokes): the fill in `svg.grv-frame` under the body, the stroke in `svg.grv-outline` over it (so a body with a background up to the frame's edge can't cover part of the stroke), edges are one SVG under the nodes. The whole view re-renders after each change, as in the timeline; there is no diffing. Every render remeasures every visible node, writing all elements first and reading all sizes after, so the browser lays out once. Measured body and label sizes are cached by the node element's HTML (`outerHTML` after it's built: body, labels, style properties, classes, width limit; `Renderer.sizeCache`), so a render measures only nodes whose element changed; the public `render()` (the host changed templates or CSS) and `document.fonts` `loadingdone` clear the cache (`clearSizes`); internal redraws go through `draw()`. Shapes from CSS are read for all nodes before any body width is written, so styles are computed once. **TBD:** virtualization, when graphs of about 1000 nodes get slow. During a drag only `place` and `drawEdges` run, with the drag delta; nothing is measured or laid out.
- **Layout stability:** a layout must give the same positions for the same data, always. No randomness except from `layout.seed`; iterate nodes and edges in data (block members: tree) order. User moves are stored in the data (`offset`, `position`), never only in the DOM.
- **Viewport:** the graph lives in graph coordinates (px at zoom 1, y down). The viewport (pan and zoom) is one transform on `.grv-viewport`; it isn't part of the data.
- **Drag and drop:** native pointer events (`src/drag.ts`), as in the timeline: a 4 px threshold (`DRAG_THRESHOLD`) between click and drag, Escape cancels, `isDragging()`.
- **Selection:** nodes or edges can be selected, one kind at a time, with the timeline's click rules (click selects only that item, click on a selected item clears, Ctrl/Cmd+Click adds or removes). Clicking the background clears. Edges are extra edges (by edge id) and tree edges (by the child node's id, since they have no id of their own); both count as edges, and Ctrl/Cmd+Click can mix them. Selected edges are drawn last, so a shared bus or spine doesn't hide them.
- **Dev dependencies:** as the timeline: Vite, Vitest, jsdom, TypeScript, oxlint with oxlint-tsgolint, React with react-dom and types, Puppeteer (only for the example images).
- **Linting:** oxlint with the timeline's `.oxlintrc.json` (correctness rules plus the promise rules, since edit methods return promises).
- **Tests:** Vitest with `jsdom`, next to the source as `*.test.ts`. jsdom has no layout, so measuring is behind an interface (`Measurer`) that tests replace with fixed sizes; layout tests need no DOM at all.
- **Module resolution:** `resolve.preserveSymlinks: true` in both Vite configs, for the same Dropbox-on-Windows reason as the timeline.
- **Browser support:** current evergreen browsers (Chrome, Edge, Firefox, Safari).
- **Backend / REST:** the component doesn't persist data. The host passes data with `parse()` and listens for change events, or sets `api_url` so the component calls the [REST API](#rest-api), with optimistic updates, one request at a time, rollback on error, re-render from the body on 409.
- **Examples in the dev server:** the examples load `../dist/graphview.js` with a classic `<script>` tag. A plugin in `vite.config.ts` rewrites it to load `src/global.ts` and turns inline scripts into modules (copy from the timeline). Keep example pages in that shape: one bundle `<script>`, one stylesheet `<link>`, then plain inline `<script>` blocks.

## Folder structure

```
/src
  index.ts          Public entry: exports, plus the default instance (init, parse, load, ...)
  lib.ts            Build entry: index.ts plus styles.css
  react.ts          Optional React component (ar-graph-view/react)
  global.ts         Dev-server entry that sets window.graph
  types.ts          Public data format (snake_case)
  model.ts          Internal model (camelCase): validation, parent tree, blocks, edit rules
  view.ts           GraphView: ties model, rendering, layout, drag, viewport and REST together; events
  render.ts         DOM: node elements, measuring, placing
  shapes.ts         Shape registry and the built-in shapes: outlines, content boxes, boundaries
  layers.ts         Link layers: which edges are shown and which pull, per block
  menu.ts           Built-in menus, inline editors, keyboard commands
  styles.ts         Resolving named and inline styles into CSS custom properties
  template.ts       {{placeholder}} string templates, escapeHtml
  edges.ts          Edge routing, arrows and edge labels
  layout/
    index.ts        Block tree, nesting, dispatch to the algorithms, presets
    hierarchy.ts    Tree layout (directions, row/column/grid children)
    network.ts      Force-directed layout (seeded, deterministic)
    manual.ts       Stored positions, grid fallback
    activity.ts     Activity network: columns by depth along links, rows from the sources
  viewport.ts       Pan, zoom, fit
  drag.ts           Pointer-event dragging of nodes and the background
  tooltip.ts        The view's own tooltips
  minimap.ts        The minimap (controls.minimap)
  api.ts            REST client
  svg.ts            SVG export
  test-utils.ts     Test helpers: a text-length Measurer, makeView, pointer events
  styles.css        Component styles; themable through --grv-* custom properties
/examples           Runnable HTML pages, listed in examples/index.html
/docs               Getting started, user guide, developer guide, api/openapi.yaml,
                    images/ (generated by the build, committed)
/scripts            export-examples.mjs (the docs' example images; last step of the build)
/dist               Build output (git-ignored)
```

## Conventions

- Every user-visible feature ships with an update to `/docs` and, where useful, an example in `/examples` (add it to `examples/index.html`).
- Document changes in [CHANGELOG.md](CHANGELOG.md) under a `## Unreleased` heading at the top of the version list. Create the heading if it doesn't exist.
- Public data format (what `parse()` takes and the REST API exchanges) uses `snake_case`. Internal TypeScript uses `camelCase`. The model keeps nodes and edges in the data format, since templates and custom attributes read them as they are; derived structures (resolved layouts in `layout/options.ts`, blocks, layers) are camelCase.
- Every edit is a function from data to new data in `model.ts` (`addNodeTo`, `patchNode`, `removeNodeFrom`, ...), and the result is parsed again (`GraphModel.parse` validates everything). So an invalid edit changes nothing, and a rollback is restoring the data from before. `commit` in `view.ts` runs it: build, parse, render, fire the event, queue the save.
- CSS classes start with `grv-`, custom properties with `--grv-`. Modifiers use `--`: `.grv-node--selected`, `.grv-label--top-left`.
- Ids (nodes, edges) are strings or numbers, compared as given (`1` and `"1"` are different ids).
- Coordinates are graph coordinates: px at zoom 1, x right, y down. `position` is a node's frame center.
- The edit rules (what a move, reparent or removal does) live in the model only. The UI and the REST client go through it, and backends written in JavaScript can import the same functions. Change the rules there, and keep CLAUDE.md, `docs/api/openapi.yaml` and the tests in step.
- Template output is inserted as HTML. `{{placeholder}}` templates escape their values; function templates must escape untrusted text themselves (`escapeHtml`, which takes any value and gives "" for `null` and `undefined`, so a template doesn't fail on a node that lacks a field).
- Keep runtime dependencies at zero; ask before adding one.

## Glossary and domain model

**View → Block → Node → Body and Labels**, with **Edges** between nodes.

| Term | Meaning |
|------|---------|
| **View** | The whole component: nodes, edges, named styles, templates and layouts, and the root layout (`view.layout`). |
| **Node** | One item, identified by `id`. Has an optional `parent`; the parent links form a forest (no cycles). Sibling order is the order in `nodes`. |
| **Tree edge** | The link from a node to its `parent`, drawn as an edge. Derived, not in `edges`. Styled by the edge style `tree` unless the node sets `parent_edge`. |
| **Edge** | An extra link in `edges` (`from`, `to`), for example a dependency or a dotted-line report, on one link layer. Doesn't affect the hierarchy layout; pulls in a network layout when its layer is one of the layout's `links`. |
| **Link layer** | A named set of links (`edge.layer`, default `links`). The tree edges are the built-in layer `tree`. Each layer has its own default style and visibility, and can be shown only in some layout types, so one graph can carry, for example, a WBS hierarchy plus a set of network links used when it's shown as a network. |
| **Layout** | How a block places its nodes: `type` (`hierarchy`, `network`, `manual`, `activity_network`) and options, given inline or by the name of a preset or a named layout in `layouts`. |
| **Block** | The unit a layout applies to. The **root block** holds the top-level nodes (no `parent`) and is laid out by `view.layout`. A node with its own `layout` starts a **sub-block**: its descendants, laid out by that layout. A block's members are its root's descendants down to, but not into, nested sub-blocks; a nested sub-block takes part in its outer block as one box (its root node with the whole sub-block's bounding box). Blocks nest to any depth. |
| **Strict** | A block with `strict: true` keeps its layout's arrangement: its members can't be moved one by one, and their stored `offset` / `position` is ignored (kept in the data). Dragging any member drags the whole block. The root layout defaults to `strict: false`, a node's `layout` to `strict: true`. |
| **Offset** | `{ x, y }`: a user move in a hierarchy or activity network block, relative to where the layout put the node. It applies to the node's subtree within the block, so moving a node carries its children along. |
| **Position** | `{ x, y }`: a node's frame center in a network or manual block, set by the user or by `freezeLayout`. |
| **Frame** | The node's shape (`rect`, `octagon`, ...), with fill and stroke. Its size comes from the style or from the body. |
| **Body** | The HTML inside the frame, from a template. Laid out in the shape's **content box**. |
| **Labels** | Text outside the frame at up to eight positions: `top_left`, `top`, `top_right`, `left`, `right`, `bottom_left`, `bottom`, `bottom_right`. |
| **Style** | Named (`styles.nodes`, `styles.edges`) or inline style properties; turned into CSS custom properties on the element. |
| **Template** | A body or label source: a `{{placeholder}}` string (in data, storable) or a function (in JS, `graph.templates`). |

## Layouts

### Types and presets

A `layout` value is a type name, a preset name, a name from the data's `layouts`, or an object. An object with `preset` (or `extends`) starts from that preset or named layout and overrides its options. Unknown names are a `parse()` error.

| Preset | Equals | Use |
|--------|--------|-----|
| `tree` | `{ type: "hierarchy", direction: "down", children: "row" }` | Plain top-down tree. |
| `org` | `{ type: "hierarchy", direction: "down", children: "row", leaves: "column" }` | Organization chart: managers side by side, teams without reports stacked in a column. |
| `wbs` | `{ type: "hierarchy", direction: "down", children: "row", below_level: { 2: { children: "column" } } }` | Work breakdown structure: top two levels across, work packages below as columns. |
| `list` | `{ type: "hierarchy", direction: "down", children: "column", indent: 24 }` | Indented outline (file-tree style): every level stacked under its parent, shifted right. |
| `grid` | `{ type: "hierarchy", direction: "down", children: "grid", columns: 3 }` | Children in a grid under their parent. |
| `network` | `{ type: "network" }` | Force-directed. |
| `manual` | `{ type: "manual" }` | Only stored positions. |
| `activity_network` | `{ type: "activity_network" }` | Activity (precedence) network: columns by depth along the links. |

`type` alone (`"hierarchy"`) is the same as `tree`. **TBD:** more types later (`radial`, `grid` of unrelated nodes), and `GraphView.registerLayout(type, fn)` for host algorithms; the block design is meant to make both a matter of adding a function in `layout/`.

### Hierarchy

Places a block as a tree (or forest, for the root block), in `layout/hierarchy.ts`, a tidy-tree algorithm (Reingold–Tilford / Walker style) working on boxes of different sizes.

| Option | Default | Meaning |
|--------|---------|---------|
| `direction` | `down` | Where children go: `down`, `up`, `right`, `left`. Everything below is described for `down` and rotates with it. |
| `children` | `row` | How a node's children are arranged: `row` (side by side on the next level), `column` (stacked in one column below the parent, shifted by `indent`, joined to it by a spine), `grid` (in `columns` columns under the parent), `both` (hanging from a spine down from the parent's frame center, alternating left and right, a row per pair), `left` / `right` (hanging on one side of that spine). Hanging subtree boxes sit `indent` from the spine. |
| `leaves` | same as `children` | The arrangement for a node whose children are all leaves. `org` uses `column`. |
| `below_level` | none | `{ <depth>: { ...options } }`: options for nodes at that depth (0 = block root) and deeper. |
| `columns` | `2` | Columns for `grid`. |
| `indent` | `24` | Shift of a `column` arrangement from the parent's start edge; gap between the spine and hanging (`both`, `left`, `right`) children. |
| `align` | `center` | Parent over its children: `center` or `start`. |
| `level_gap` | `48` | Space between levels. |
| `sibling_gap` | `16` | Space between siblings. |
| `subtree_gap` | `32` | Space between neighboring subtrees. |
| `routing` | `orthogonal` | Default routing of tree edges in this block (see [Edges](#edges)). |
| `strict` | see Strict | |

A node's `arrange` (an arrangement name) overrides `children` / `leaves` for that node's own children only, in any hierarchy block; it doesn't start a block. Changed with `setLayout(arrangement | null, node_id, { children: true })`, not `updateNode`.

A node with `assistant: true` is an **assistant** of its parent (hierarchy blocks only): it hangs beside a spine down from the parent's frame center, `indent` from it, in a band between the parent and its other children, which start `level_gap` below the band. Several alternate left and right in rows of two; when the other children are a `column`, all go right (the column's spine runs on the left). The other children's arrangement is chosen from them alone (`leaves` when they are all leaves). Tree edges to assistants are hanging edges, and the bus to the other children runs `level_gap / 2` above them. Changed with `updateNode`.

Boxes used for spacing are each node's frame plus its outside labels (`view.labels_in_layout`, default `true`), so labels don't overlap neighbors. A collapsed node is a leaf. A nested sub-block is one box. User `offset`s are added after the layout: a node's final place is its layout place plus its own offset plus the offsets of its ancestors inside the block. The layout itself never sees offsets, so it stays stable.

### Network

Force-directed, in `layout/network.ts`: springs along tree edges and extra edges between members, repulsion between members (a member sub-block repels as its whole box), a weak pull to the center, and overlap removal at the end so boxes never overlap.

| Option | Default | Meaning |
|--------|---------|---------|
| `link_distance` | `120` | Spring rest length, between box edges. |
| `repulsion` | `1` | Relative strength of repulsion. |
| `iterations` | `300` | Simulation steps. Runs synchronously; **TBD** run it in idle slices above some size. |
| `seed` | `1` | Seed for the start positions (otherwise placed on a spiral in data order). |
| `links` | all shown | The link layers whose links pull as springs, for example `["tree", "flow"]`. Default: every layer shown in this layout. A layer can pull without being shown only by listing it here. |
| `freeze` | `on_drag` | `on_drag`: the first user drag in this block stores every member's current `position` (one bulk save, `layout_frozen` event), so the others stay where they are. `never`: only the dragged node gets a `position`; the others are recomputed around it. |
| `strict` | see Strict | |

Members with a `position` are fixed in the simulation; the rest are placed around them. With every member positioned, the layout is the stored positions.

### Manual

Members are drawn at their `position`. Members without one go in a grid to the right of the positioned ones, in data order, and get a position the first time the user drags them.

### Activity network

A grid of columns and rows, in `layout/activity.ts` (described for the default direction `right`). The links of the layout's `links` layers (default: every layer shown in this layout, as for a network; tree links run parent → child) order the members: a member's column is the length of the longest chain of links before it, so members without predecessors are in the first column. Rows come from a depth-first walk from those sources, in data order: each source starts a new row; a member is placed once all its predecessors are, on the first free row in its column at or below the highest row of its predecessors, so a chain stays on one row and branches open rows below it. A link that spans columns gets a **corridor**, like the dummy nodes of a layered layout: a row free in every column it passes, its source's row when that is free, else the first row below that is free there and in the source's column. Corridors are reserved when the walk reaches the link, like cells, so later members go around them, and a link's target counts the corridor's row (not its source's) as the row it comes from. Links that close a cycle are ignored (depth-first back edges, in data order). Columns are as wide as their widest box, rows as high as their highest, and each box is centered in its cell.

| Option | Default | Meaning |
|--------|---------|---------|
| `direction` | `right` | Where later columns go: `right`, `left`, `down`, `up`. |
| `links` | all shown | The link layers whose links order the members. |
| `level_gap` | `48` | Space between columns. |
| `sibling_gap` | `16` | Space between rows. |
| `routing` | `orthogonal` | Default routing of the edges whose deciding block this is (extra and tree edges). |
| `strict` | see Strict | |

User moves are `offset`s, as in a hierarchy (added after the layout, carrying the node's tree descendants in the block). Orthogonal edges are routed by `activityRoute` in `edges.ts`: out of the source's far side along its row, across in the gap `level_gap / 2` before the target's column, into the target's near side (edges into one target share the last stretch). The layout gives each forward link its gaps and corridor (`GraphLayout.activityLinks`, by `linkKey(from, to)`: `drop` and `turn` the middle of the gap after the source's column and before the target's, `corridor` across; relative to the source's or target's center), used while the nodes are where the layout put them. A link with a corridor drops into it in the gap after the source and runs along it. Then `spreadLanes` gives the turns (stretches across the rows) that run in the same gap and overlap their own lanes, spread around the middle of the gap at most 10 px apart; turns share a lane only where edges meet anyway: the first turns of edges from one node, or the last turns of edges into one node, on the same layer. Lanes are ordered so overlapping turns don't cross (for direction `right`): turns going down left of turns going up; of two going down, the one ending lower nearer the source and, on equal ends, the one starting higher nearer the target; going up the mirror image. Each turn goes right of every lane holding a turn it overlaps and doesn't share with. `drawEdges` routes every edge first, then spreads the lanes, then draws. An edge whose target isn't ahead of its source is routed as other edges.

### Nesting

`layout/index.ts` builds the block tree, then lays blocks out inside out: each sub-block is laid out on its own (relative to its root's frame), its bounding box becomes its root's box in the outer block, and the outer layout places that box. Placing the root places the whole block. The outer layout's offset or position for the root moves the whole block. Tree edges from a sub-block root to its parent belong to the outer block.

Examples: an org chart (`org`) whose IT department is a strict `list`; a network of systems (`network`) where each system node shows its components as a strict `tree`.

## Nodes

### Shapes

Set by the style property `shape` (or the custom property `--grv-shape` from CSS). Drawn as an SVG path in `.grv-frame`, sized to the frame. Each shape has a content box (where the body goes) and a boundary function (where straight and curved edges end), both in `shapes.ts`.

| Shape | Outline | Content box |
|-------|---------|-------------|
| `rect` | Rectangle. | Frame minus `padding`. |
| `rounded` | Rectangle with `radius` corners (default 6). | Frame minus `padding`. |
| `pill` | Fully round ends. | Inset to where its corners meet the end arcs at 45°, minus `padding`. |
| `circle` | Circle; the frame is square (the larger of the two sizes). | Inscribed square, minus `padding`. |
| `ellipse` | Ellipse. | Inscribed rectangle (`w/√2 × h/√2`), minus `padding`. |
| `diamond` | Rhombus. | `w/2 × h/2`, minus `padding`. |
| `hexagon` | Points left and right, `corner` (default 25% of the width) cut on each side. | Frame minus `corner` on each side horizontally, minus `padding`. |
| `octagon` | Corners cut by `corner` (default 29% of the shorter side, near-regular). | Frame minus `corner / 2` on each side, minus `padding`. |
| `none` | No frame drawn; the body is the node. | Frame minus `padding`. |

### Registering shapes

Hosts add shapes with `registerShape(name, definition)`: the static `GraphView.registerShape` for every view, or `graph.registerShape` / `view.registerShape` for one view. Register before `parse()`: an unknown `shape` in the data is a `parse()` error, while an unknown `--grv-shape` from CSS draws a `rect` and logs a warning once. Re-registering a name replaces it and re-renders views that use it; built-in names can't be replaced (`GraphError` `conflict`). The built-in shapes are registered the same way in `shapes.ts`, so they are the reference for the interface.

```ts
interface ShapeDefinition {
  // The outline, in frame coordinates (0,0 top-left, w × h). Give one of the two:
  polygon?(w: number, h: number, options: ShapeOptions): [number, number][];  // corners, clockwise
  path?(w: number, h: number, options: ShapeOptions): string;                 // SVG path data
  // Where the body goes, in frame coordinates, before `padding`. Default: the whole frame.
  contentBox?(w: number, h: number, options: ShapeOptions): { x: number; y: number; width: number; height: number };
  // Where a line from the frame center towards (dx, dy) leaves the outline, relative to the center.
  // Default: computed from `polygon`; required with `path`.
  boundary?(w: number, h: number, dx: number, dy: number, options: ShapeOptions): { x: number; y: number };
  aspect?: number;                 // fixed width / height ratio (1 for a circle or star); default free
  options?: Record<string, number | string | boolean>;  // extra style properties and their defaults
}
```

- `options` declares extra style properties for the shape (for a star: `points: 5`, `inner: 0.5`); they're valid in node styles (checked against the default's type) and passed to every function, merged over the defaults. CSS sets them as `--grv-shape-<name>`.
- The functions must be pure and fast; they run on every layout. A function that throws is logged, and the node is drawn as a `rect`.
- Auto size (no `width` / `height`) finds the smallest frame whose content box holds the body: the content box is computed at a reference size and scaled, which assumes it grows in proportion to the frame (true for all built-ins); `aspect` is kept.
- `toSVG()` writes the same outline.

See [examples/custom-shapes.html](examples/custom-shapes.html) for a star, a tag and a cloud (`path` with its own `boundary`).

### Size

Style properties `width` and `height` fix the frame size. Without them the frame fits its body: the body is measured with `max_width` (default 240) as its width limit, and the frame grows until its content box holds the body, within `min_width` / `min_height` (defaults 40 / 32). A circle stays round. A body larger than a fixed content box is clipped (`overflow: hidden`); the style property `overflow: "visible"` lets it spill.

### Body

The body is the first of these that gives a result:

1. `graph.templates.node_body(node, info)`: a function returning an HTML string or a DOM node; `undefined` means "not this node", go on.
2. The node's `template` (or its style's `template`): a name looked up first in `graph.templates.bodies` (functions), then in the data's `templates` (strings).
3. `view.template`, looked up the same way.
4. The default: the node's `text`, escaped.

`info` is `{ depth, children, collapsed, selected, block }`. String templates replace `{{path}}` with the node's value at that path (`{{text}}`, `{{owner.name}}`), HTML-escaped; a missing value gives an empty string. `{{#path}}...{{/path}}` shows its content only when the value is truthy (no loops; use a function for more). That is all: string templates are deliberately small so they can be stored with the data and edited by users safely. Placeholders are filled in `template.ts`.

Buttons, links and form fields in a body work without starting a drag or selecting (as in the timeline's task bars).

### Labels

Outside labels sit just outside the frame:

```
 top_left        top        top_right
          ┌─────────────────┐
   left   │      body       │   right
          └─────────────────┘
 bottom_left    bottom    bottom_right
```

`top_*` labels sit above the frame, aligned with its left edge, center or right edge; `bottom_*` below it; `left` and `right` beside it, vertically centered. Each is a template string or `null` (none). They come from, in order (each position independently): the node's `labels`, its style's `labels`, `view.labels`. `graph.templates.node_label(node, position, info)` overrides any of them. A label's element is `.grv-label.grv-label--<position with ->`, styled by `--grv-label-*` properties. Gap to the frame: `label_gap` style property (default 4).

### Styles

Style properties, in `styles.nodes.<name>`, or inline on a node (`style: { fill: "#fde" }`):

`shape`, `width`, `height`, `min_width`, `min_height`, `max_width`, `padding`, `radius`, `corner`, `fill`, `stroke`, `stroke_width`, `dash` (`solid`, `dashed`, `dotted`, or a dash array string), `shadow` (boolean), `color` (body text), `font_size`, `template`, `labels`, `label_gap`, `overflow`, `class` (extra CSS classes).

A node's `style` is a name, an object, or an array of both, merged left to right over `styles.nodes.default` (if defined) and `view.node_style`. In `styles.ts` the result becomes inline custom properties on `.grv-node` (`--grv-node-fill`, `--grv-node-stroke`, `--grv-shape`, ...), so the stylesheet and the SVG frame read the same values, and CSS from the host can set any of them on its own classes (from `class` or `templates.node_class`). Inline values from the data win over class rules. The shape and its options (`--grv-shape`, `--grv-shape-<option>`) are read back with `getComputedStyle` while measuring, which is what makes shapes settable from CSS; sizes and padding come from the data only.

### Collapse

`collapsed: true` hides a node's descendants and their edges; edges from hidden nodes are redrawn to the nearest visible ancestor (dashed, **TBD** whether merged). With `view.collapsible` (default `true`) a node with children gets a toggle (`.grv-toggle`, showing the number of hidden descendants when collapsed). `collapse()`, `expand()`, `toggle()`; events `node_collapsed` / `node_expanded`; saved as a node patch.

## Edges

| Field / style property | Meaning |
|------------------------|---------|
| `id`, `from`, `to` | Required on extra edges. Both ends must be known nodes; `from` = `to` is invalid. |
| `layer` | The link layer, default `links`. Must be `links` or a name in `link_layers`; `tree` is reserved. |
| `text` | Label at the middle of the path (template string; placeholders read the edge). |
| `bends` | `[{ x, y }, ...]`: points the edge runs through (corners of an orthogonal edge, bends of a straight one, points on a curved one), relative to the middle between the two frame centers; set by moving segments and bends. On tree edges in the child's `parent_edge`. |
| `source_anchor`, `target_anchor` | `{ x, y }`, each -1 to 1 (not both 0): where the end sits on the node's outline, as a point in its frame (center 0, frame edges ±1); the edge ends where the line from the center through it leaves the outline. Default: the end faces the other end. On tree edges they are in the child's `parent_edge` (source: the parent). Not used on an edge redrawn to a collapsed ancestor. |
| `style` | Name, object or array, as for nodes, merged over `styles.edges.default`, `view.edge_style` and the layer's `style`. Tree edges use the `tree` layer's style (default `styles.edges.tree`), then the node's `parent_edge` (`{ style, text }`). |
| `stroke`, `stroke_width`, `dash` | As for nodes. |
| `routing` | `straight`, `orthogonal`, `curved`. Default: the block's `routing` for tree edges, `straight` for extra edges. |
| `source_arrow`, `target_arrow` | `none`, `arrow` (filled), `open`, `diamond`, `open_diamond`, `circle`, `bar`. Defaults: `none` / `arrow` for extra edges, `none` / `none` for tree edges. |
| `class` | Extra CSS classes. |

Routing, in `edges.ts`:

- **Tree edges with `orthogonal`** use the hierarchy's own geometry: for `row` and `grid` children a bus (down from the parent's bottom center to mid-gap, across, down to each child's top center). A row's bus stays where the layout put it (`TreeInfo.bus`, relative to the parent's frame center) when single children are moved by `offset`: a child moved away gets a longer drop, one moved closer pulls its own bus up to `level_gap / 4` above it, but never closer than `level_gap / 4` past the parent's box, labels included (`busMin`); for `column` children a spine along the indent; for hanging children (`both`, `left`, `right`) a spine down from the parent's bottom center, then across to the child's near side. These follow the direction.
- **`straight`** and **`curved`** (a cubic Bézier) run between frame centers and end at the shapes' boundaries, so an octagon's edge stops at the octagon.
- **`orthogonal` for other edges**: an elbow path between the facing sides of the two frames. **TBD:** obstacle avoidance; not in the first version.
- Several edges between the same two nodes are spread apart (curved edges bow out alternately). In an activity network, edges get **ports** instead (`activityPorts` in `edges.ts`): at each side of a node (out of a source, into a target) each layer's edges get their own point, and edges on one layer share theirs (they fan out or merge there), except several on one layer between the same two nodes. The points are ordered top to bottom (for direction `right`) by where their edges go (the mean of the other ends, relative to the node), ties by layer in the order first seen, so they don't cross; the point whose edges go straightest stays at the middle of the side (of equally straight ones going up, the last), the others 14 px apart, closer on a small node. `drawEdges` prepares every edge, gives the activity network edges their ports, routes, spreads the lanes, then draws.

### Link layers

`link_layers` in the data declares layers and their settings; `tree` (the parent links) and `links` (the default for edges) always exist and can be configured the same way:

```js
link_layers: {
  tree:  { text: "Breakdown", layouts: ["hierarchy"] },            // parent links: hidden in a network
  deps:  { text: "Dependencies", style: "dependency" },             // shown in every layout
  flow:  { text: "Work flow", style: "flow", layouts: ["network"] } // only when shown as a network
}
```

| Setting | Default | Meaning |
|---------|---------|---------|
| `text` | the name | Name in the built-in menu's layer list. |
| `style` | none | Default edge style for the layer's edges. |
| `visible` | `true` | Shown at all. Saved; `setLayerVisible()` and the menu change it. |
| `layouts` | all | Layout types (`hierarchy`, `network`, `manual`, `activity_network`) whose blocks show the layer. An edge is drawn when its layer is visible and shown in the layout of the block that holds both ends, or, for an edge between blocks, of their nearest common block. |

Hidden layers don't pull in a network unless the layout's `links` names them. The hierarchy layout always uses the parent links, whether `tree` is shown or not (**TBD:** a hierarchy built from another layer's links instead of `parent`). `layers.ts` holds these rules; the block tree gives each edge its deciding block.

### Moving edge ends

With `view.edge_handles: true` (default `false`), each selected edge (extra or tree) shows a small circle (`.grv-edge-handle`, in `svg.grv-handles` above the nodes) at both ends. Dragging one moves that end around its node: the pointer's direction from the node's center becomes the end's anchor (`anchorToward` in `edges.ts`, snapped to the middle of a side within 8 %). While dragging only `drawEdges` runs, with the anchor as a preview (`Renderer.preview`); on release it's saved (`updateEdge`, or `updateNode` with the child's `parent_edge` for a tree edge); Escape cancels; a double-click on a handle removes the anchor. `dragging_started` / `dragging_ended` have `kind: "edge_end"`.

**Moving segments:** a selected edge whose drawn path is orthogonal (routing `orthogonal`) also shows a dot (`.grv-segment-handle`, `--vertical` / `--horizontal`) in the middle of each segment of 24 px or more. Dragging it moves that segment across (`moveSegment` in `edges.ts`); on release the path's inner corners are saved as the edge's `bends` (`parent_edge.bends` for a tree edge), relative to the middle between the two frame centers (`bendOrigin`), so they move along with the nodes (half as much when one end moves). Moving an end segment clears that end's anchor. With the **detour key** held at the press (option `detour_key`: `shift` (default), `ctrl`, `alt`, `meta`, `none`; `setDetourKey()` / `getDetourKey()`; React prop `detourKey`), the drag pulls a section out of the segment instead (`pullSegment`): four corners inserted, a three-sided detour `detourWidth` wide (a third of the segment, 16 to 120 px) centered on its middle; the anchors stay. While the key is held (window key events, pointer moves over the view) the root has `grv--detour`, which draws the segment dots as "add" dots. Escape cancels; a double-click on a dot clears `bends`. `dragging_started` / `dragging_ended` have `kind: "edge_segment"`. **Joining points in line** (every move of a route drag, so the preview shows it): orthogonal paths go through `reduceCorners`: an inner segment (not one at either end) shorter than `REDUCE_TOLERANCE` (6 screen px, divided by the zoom) is removed with its two corners, and the parallel segments around it become one line at the place of the one not being moved; corners in line go. A path left with no inner corners keeps one bend in its middle (no bends would route it automatically). Straight and curved edges go through `reduceBends`: a bend within that distance of the segment between its neighbours (an end: its anchor point, else its frame center) is removed, repeatedly, so a moved bend and any neighbour it puts in line both go; none left saves `bends: null`. An orthogonal edge with bends is routed by `bentRoute`: through the bends (a corner added between two that aren't in line); each end leaves its frame square to a side, perpendicular to the segment between its first two bends (with one bend: across the frame's width when the bend is above or below it, else across its height), from the side facing the bend and lined up with it (`sidePoint`, kept 10 px inside the side, so an end segment slides along the side but not past it), or from its anchor, square to the anchor's side; a step out of `STUB` px first when the bend is behind. An edge redrawn to a collapsed ancestor ignores `bends`.

**Bends on straight and curved edges:** a selected straight or curved edge shows a dot (`.grv-segment-handle--add`, `data-insert`) in the middle of each piece of its path (`pieces`, `pieceMiddle`; a segment, or a cubic at t = 0.5) whose chord is 24 px or more: dragging it inserts a bend there (index = the piece's) and moves it. Each bend has a handle (`.grv-bend-handle`, `data-bend`): drag moves it, double-click removes it (`bends` cleared with the last). Routed by `throughRoute`: straight is a polyline start → bends → end; curved is a Catmull–Rom spline through them as a chain of cubic pieces (`Route` `cubic` has `3n + 1` points), tangents along the neighbours, at a free end towards the next point, at an anchored end square out of its side. A free end faces its nearest bend (`boundaryPoint`). The label sits at the middle piece's middle, or on the middle bend. The same `bends` serve all three routings.

An edge with an anchored end is routed by `anchoredRoute`, not the tree bus: `straight` between the end points; `curved` leaving and arriving square to the sides; `orthogonal` (elbow) by `elbow()`: square to both sides, at least 20 px out before turning, at most five segments, going around when the sides face the same way or away from each other. A free end faces the other end (for elbow edges the middle of the facing side).

### Drawing

Edges are drawn in `svg.grv-edges` under the nodes, one `g.grv-edge.grv-layer--<name>` per edge (with `--grv-edge-stroke` and `--grv-edge-stroke-width` from its style, so CSS classes can set them too); arrows are SVG markers that take the edge's stroke color; edge labels are HTML in `.grv-edge-labels` above the edges. Selected edges get `--grv-selected`.

## User interface

- **Heading:** a non-empty `view.name` is shown as a heading (`.grv-title`) above the graph area, as in the timeline.
- **Container size:** the view fills its container (which gets `position: relative; overflow: hidden`). A container without a height gets `view.height` (default 480 px). `ResizeObserver` keeps it laid out; `resize()` does it on demand; a hidden view isn't laid out until shown.
- **Initial viewport:** after `parse()` / `load()` the graph is fitted (`fit()`), unless `view.fit` is `false`, then it's at zoom 1 with the graph's top-left corner at the top-left.
- **Pan and zoom:** drag the background to pan. The wheel scrolls (pans); Ctrl+wheel (and pinch) zooms around the pointer (`wheel: "scroll"`, the default; `wheel: "zoom"` makes the plain wheel zoom). `view.zoom` `{ min, max }` default `{ min: 0.1, max: 4 }`. Events: `viewport_changed`. With `controls`, buttons for zoom in, zoom out and fit (`.grv-zoom`), and the [built-in menu](#built-in-menu).
- **Minimap:** `controls: { minimap: true }` (not in `controls: true`; `setControls`) adds `.grv-minimap.grv-control` in the stage's bottom right corner (`minimap.ts`): an SVG with each visible node's outline (its shape's path, in its `--grv-node-fill`) and each drawn edge's path, plus the visible part (`.grv-minimap-view`). Its `viewBox` covers the graph's bounds and the visible part, so the outline never leaves it; strokes are scaled to stay about 1 px (`--grv-minimap-scale`). Redrawn after each render, the outline moved on `viewport_changed` and `resize()`; not during a node drag. A press or drag in it centers the view on that graph point. Size from `--grv-minimap-width` / `--grv-minimap-height` (180 × 120 px). Left out of `toSVG()` (a control).
- **Tooltips:** an item's `tooltip` or `templates.tooltip_text(item, kind)` (plain text) is the browser's tooltip (`title`; an SVG `<title>` on edges). With `templates.tooltip_content(item, kind)` (HTML or a DOM node; `undefined`: the text; `""`/null: none) or `tooltip_class(item, kind)` set, the view draws its own, as the timeline does (`tooltip.ts`): nodes and extra edges get `data-tip` (the text) instead of `title`, and `.grv-tooltip` (`position: fixed`, in the root) follows the pointer, flipped to stay in the window; hidden while dragging, linking, over `.grv-control`, after a press on the item (until the pointer leaves it), on wheel and on leaving the view; none on touch. Tree edges have no tooltip.
- **Dragging nodes:** a press on a node that moves past 4 px drags it; released earlier it's a click.
  - In a non-strict hierarchy or activity network block: the node and its subtree move; on drop the node's `offset` is updated (`node_moved`).
  - In a non-strict network or manual block: the node moves; on drop its `position` is set, after a freeze per `freeze` (`node_moved`, `layout_frozen`).
  - In a strict block: the whole block moves; on drop its root's `offset` or `position` (in the outer block) is updated.
  - Multi-selection: dragging a selected node drags every selected node (each by its own rule; one `nodes_moved` event and one bulk save).
  - `draggable: false` on a node pins it (and its strict block, if it's the root).
  - Escape cancels.
- **Reparenting:** with `view.reparent: true` (default `false`), dragging a node in a hierarchy block over another node's frame for 400 ms highlights it (`.grv-drop`); dropping there makes it the parent (`reparentNode`, event `node_reparented`), and the node's `offset` is cleared. Dropping elsewhere is a move. A drop that would create a cycle isn't offered. **TBD:** dropping between siblings to reorder.
- **Resetting:** `resetLayout(node_id?)` clears the offsets and positions in a node's subtree (the whole view without an id), saved as one bulk change; with `controls`, a "Reset layout" item in the menu.

### Built-in menu

With `controls: true` (or `controls: { menu: [...items], zoom: true, layers: true }` to pick) the view brings its own editing UI, in `menu.ts`. Every item calls the public API, so it fires the usual events and is saved like any other change. `toSVG()` leaves it out.

- **Node menu:** a `⋯` button (`.grv-node-menu-button`) on the hovered or selected node, or right-click (long press on touch) on a node. Items:

  | Item | Does | Shown when |
  |------|------|------------|
  | `add_child` | `addNode(new, { parent: node })`, then rename | always |
  | `add_sibling_before`, `add_sibling_after` | `addNode(new, { parent: node.parent, index })`, then rename | always (top-level nodes get top-level siblings) |
  | `rename` | Inline editor over the body for `text` (Enter or blur saves, Escape cancels, empty is ignored) → `updateNode(id, { text })` | always |
  | `link` | Pick a layer (sub-menu, when there is more than one editable layer), then click the target node → `addEdge({ from, to, layer })`; Escape cancels | there are visible layers besides `tree` |
  | `collapse` / `expand` | `toggle(id)` | the node has children |
  | `reset_position` | `resetLayout(id)` | the node or its subtree has an offset or position |
  | `delete` | `removeNode(id)`; a node with children asks "delete with children / keep children" (`children: "remove"` / `"lift"`) | always |

- **Edge menu:** right-click on an edge: `edit_text` (inline editor on the edge label), `move_to_layer` (sub-menu), `delete`.
- **View menu** (`.grv-menu`, top left, and right-click on the background): `add_node` (top-level, at the click point in network and manual blocks), `layout` (sub-menu of the presets for the root layout), `layers` (a checkbox per layer → `setLayerVisible`), `reset_layout`, `fit`.
- **Keyboard**, with one node selected and focus in the view: Tab adds a child, Enter a sibling after, F2 renames, Delete removes (asking as above), Escape closes the menu or cancels. Tab, Enter, F2 and Delete follow the node menu: they do nothing when `node_menu` removed or disabled their item (`add_child`, `add_sibling_after`, `rename`, `delete`). Arrow keys move the selection along the hierarchy (parent, first child, previous and next sibling).
- **New nodes:** `options.new_node(context)` gives the data for a node the menu creates, with `context` `{ kind: "child" | "sibling" | "top", parent, index, siblings, view }` (data format); the host fills ids, WBS codes, default fields. Without it the node is `{ id: <unique "n1", "n2", ...>, text: "New node" }`. Returning `null` cancels. It may return a promise (for example to ask the server for an id). The view's `node_defaults` (data, changed with `updateView`) come first: a new node is `{ ...node_defaults, ...(new_node's result or { id, text }) }`, so `new_node` and the menu's text win over them.
- **Customizing:** `graph.templates.node_menu(node, items)` and `edge_menu(edge, items)` / `view_menu(items)` get the item list (`{ id, text, disabled?, items?, action? }`) and return it changed: remove, disable or reorder built-ins, or add the host's own items with an `action(node, view)`. Item texts come from `options.texts` (English defaults), for translation.
- `draggable: false` doesn't stop menu edits; hosts that need read-only nodes remove the items in `node_menu`, or leave `controls` off.
- The menu is plain DOM in `.grv-popup`, positioned in the container (flipped to stay inside), closed on outside click, scroll or zoom. Presses in it never drag or select (`drag.ts` ignores `.grv-control`).
- **Drops from outside the view:** `targetAt(x, y)` gives `{ node_id, position }` (the node under the point, if any, and the graph point), `highlightTarget(target)` highlights, and `addNode()` adds, as the timeline's `targetAt` / `addEntry`.

### Not built yet

Later and **TBD**: screen-reader support, edge creation by dragging from a node (the menu's `link` covers it first), obstacle-avoiding edge routing, more layout types and registered layouts, a hierarchy from a layer other than `parent`, virtualization of large graphs.

## Data format

Input to `parse()`, output of `serialize()`. See [examples/basic.html](examples/basic.html) and the types to be written in `src/types.ts`.

```js
{
  version: 7,                          // optional; server version, used by the REST API
  view: {
    id: "g1",                          // required when api_url is set
    name: "Website relaunch",          // heading; "" for none
    layout: "wbs",                     // root layout: preset, type, named layout or object
    template: "card",                  // default body template name
    labels: { top_left: "{{code}}" },  // default outside labels
    node_style: "task",                // default node style (name, object or array)
    edge_style: "dependency",          // default style for extra edges
    labels_in_layout: true,            // default true: labels take space in the layout
    collapsible: true,                 // default true
    reparent: false,                   // default false
    selection: true,                   // default true
    fit: true,                         // default true: fit the graph after loading
    edge_handles: false,               // default false: drag handles on the ends of selected edges
    node_defaults: { owner: "" },      // attributes every node made with the built-in menu starts with (not id or parent)
    height: 480,                       // used when the container has no height
    zoom: { min: 0.1, max: 4 }
  },
  styles: {
    nodes: {
      default: { shape: "rounded", padding: 8 },
      phase:   { shape: "octagon", fill: "#e8f0fe", stroke: "#3367d6", width: 180 },
      task:    { shape: "rect", labels: { bottom_right: "{{cost}}" } }
    },
    edges: {
      tree:       { stroke: "#8c959f" },
      dependency: { stroke: "#cf222e", dash: "dashed", routing: "curved", target_arrow: "arrow" }
    }
  },
  templates: {                         // string templates, by name
    card: "<div class='title'>{{text}}</div>{{#owner}}<div class='owner'>{{owner}}</div>{{/owner}}"
  },
  layouts: {                           // named layouts
    team: { preset: "list", strict: true }
  },
  link_layers: {                       // optional; "tree" and "links" always exist
    tree: { layouts: ["hierarchy"] },
    deps: { text: "Dependencies", style: "dependency" },
    flow: { text: "Work flow", layouts: ["network"], visible: true }
  },
  nodes: [
    { id: "1", text: "Website relaunch", style: "phase", code: "1" },
    { id: "1.1", parent: "1", text: "Design", style: ["phase", { fill: "#fff8c5" }], code: "1.1",
      offset: { x: 0, y: 24 } },                            // user move in a hierarchy
    { id: "1.1.1", parent: "1.1", text: "Wireframes", code: "1.1.1", owner: "Ana", cost: 1200,
      labels: { top_right: "{{status}}" }, status: "done" },
    { id: "1.2", parent: "1", text: "Build", code: "1.2", layout: "team", collapsed: false,
      parent_edge: { style: { dash: "dotted" } } },
    { id: "x", text: "Hosting", position: { x: 600, y: 40 }, draggable: false }
  ],
  edges: [
    { id: "e1", from: "1.1.1", to: "1.2", layer: "deps", text: "finish to start" },
    { id: "f1", from: "1.1.1", to: "x", layer: "flow" }
  ]
}
```

Node fields the view knows: `id`, `text`, `parent`, `style`, `template`, `labels`, `layout`, `arrange`, `assistant`, `collapsed`, `offset`, `position`, `draggable`, `parent_edge`, `tooltip`. Any other attribute is the host's own (`Node.custom`): kept, returned by `serialize()`, readable from templates (`{{cost}}`), changeable with `updateNode()`. The same for edges (known: `id`, `from`, `to`, `layer`, `text`, `style`, `tooltip`, `source_anchor`, `target_anchor`, `bends`). `serialize()` writes defaults only when they were given.

`parse()` throws on invalid data: duplicate node or edge ids; a `parent` or edge end that isn't a node; a parent cycle; an edge from a node to itself; an unknown style, template, layout, preset or layer name (or a layer named `tree` on an edge); an unknown layout type in a layer's `layouts`; an unknown (unregistered) shape, or a shape option of the wrong type; arrow, routing, direction, children arrangement (in a layout or a node's `arrange`) or layout type; a layout option of the wrong type; an `offset` or `position` without numeric `x` and `y`; a `source_anchor` / `target_anchor` (on an edge or a `parent_edge`) that isn't `{ x, y }` from -1 to 1, not both 0; `bends` that aren't a list of `{ x, y }`; an invalid CSS color; a non-boolean `collapsed`, `draggable` or `assistant`; an unknown label position; a template string with unbalanced `{{#...}}` sections.

## JavaScript API

The default instance is `graph`; `new graph.GraphView(container, options)` (or `import { GraphView }`) makes more. All edit methods apply the change at once, fire their event, and return a promise that settles when it's saved (at once without `api_url`). They reject with a `GraphError` (`not_found`, `conflict`, `invalid`) without changing anything, or after a failed save (`ApiError`, or `SaveCancelledError` behind a failed one). Methods that change nothing resolve to `false` without the event.

| Call | Purpose |
|------|---------|
| `graph.init(container, { api_url?, fetch?, controls?, wheel?, detour_key?, new_node?, texts? })` | Creates the default instance in an element or element id. `controls`, `new_node` and `texts`: see [Built-in menu](#built-in-menu); `detour_key`: see [Moving edge ends](#moving-edge-ends). |
| `graph.setDetourKey(key)`, `getDetourKey()` | The modifier that pulls a detour out of an elbow edge's segment: `shift` (default), `ctrl`, `alt`, `meta`, `none`. React: the `detourKey` prop. |
| `graph.setControls(controls)` | Turns the built-in menu on or off, or changes its items. React: the `controls` prop. |
| `GraphView.registerShape(name, definition)`, `graph.registerShape(...)`, `unregisterShape(name)` | Adds a node shape for every view, or for one view. See [Registering shapes](#registering-shapes). `getShapes()` lists the names. |
| `graph.updateView(patch)` | Changes view settings (`name`, `template`, `labels`, `node_style`, `edge_style`, `labels_in_layout`, `collapsible`, `reparent`, `selection`, `fit`, `edge_handles`, `node_defaults`, `height`, `zoom`; `null` clears); `layout` and `link_layers` have their own calls. Fires `view_updated` `{ view, old_view }`. |
| `graph.setLayerVisible(layer, visible)`, `getLayers()` | Shows or hides a link layer (saved as `link_layers.<name>.visible`; fires `layer_changed` `{ layer, visible }`); lists the layers with their settings and edge counts. |
| `graph.openMenu(target, point?)`, `closeMenu()`, `startRename(node_id)`, `startLink(node_id, layer?)` | Opens the built-in menus and editors from code (for the host's own buttons). `target`: `{ node_id }`, `{ edge_id }` or `"view"`. |
| `graph.parse(data)`, `graph.load(view_id)`, `graph.serialize()` | Load data and render; load with `GET /views/{id}`; return the current data. |
| `graph.render()`, `graph.resize()`, `graph.destroy()` | Redraw (after changing templates); lay out for the container's size; remove the view. |
| `graph.templates` | `node_body`, `node_label`, `bodies` (named body functions), `node_menu`, `edge_menu`, `view_menu` (menu items), and class templates `node_class(node, info)`, `edge_class(edge)`, `label_class(node, position)`; `tooltip_text(item, kind)` (plain text: the browser's tooltip), `tooltip_content(item, kind)` and `tooltip_class(item, kind)` (the view's own tooltip, see [Tooltips](#user-interface)). Shared with the default instance by `init()`. React: the `templates` prop. |
| `graph.setLayout(layout, node_id?, { children? })` | Sets the root layout, or a node's (`null` removes a node's own layout). With `{ children: true }`: only the arrangement of the node's own children (`layout` an arrangement name or `null`), stored as its `arrange`, no block. Fires `layout_changed` (`{ node_id, layout, children? }`). |
| `graph.resetLayout(node_id?)` | Clears offsets and positions in the subtree (all without an id). Fires `layout_reset` `{ node_id, nodes }`. |
| `graph.freezeLayout(node_id?)` | Stores the current position of every member of the block rooted at `node_id` (the root block without one), for network and manual blocks. Fires `layout_frozen`. |
| `graph.addNode(data, { parent?, index? })` | Adds a node (data format); `index` among its siblings (default last). Fires `node_added`. |
| `graph.updateNode(id, patch)` | Changes `text`, `style`, `template`, `labels`, `assistant`, `tooltip`, `parent_edge`, `draggable` or custom attributes; `null` clears. `id` can't change; `parent`, `layout`, `arrange`, `offset`, `position` and `collapsed` have their own calls. Fires `node_updated` `{ node_id, node, old_node }`. |
| `graph.moveNode(id, { offset } \| { position })`, `moveNodes([{ id, offset \| position }])` | Moves as a drop does. Fires `node_moved` / `nodes_moved`. |
| `graph.reparentNode(id, parent \| null, index?)` | Changes the parent (or makes it top-level); rejects a cycle (`invalid`). Clears its offset. Fires `node_reparented` `{ node_id, parent, old_parent, index }`. |
| `graph.moveNodeInOrder(id, index)` | Reorders among its siblings. Fires `node_reordered`. |
| `graph.removeNode(id, { children: "remove" \| "lift" })` | Removes a node and its edges; its children are removed too (default) or lifted to its parent. Fires `node_removed` `{ node_id, node, removed, edges }`. |
| `graph.addEdge(data)`, `updateEdge(id, patch)`, `removeEdge(id)` | Extra edges. Fire `edge_added`, `edge_updated`, `edge_removed`. |
| `graph.collapse(id)`, `expand(id)`, `toggle(id)`, `expandAll()`, `collapseToDepth(depth)` | Collapse state. `collapseToDepth(d)` shows depths 0 to `d` (0 = top level): it collapses the nodes at depth `d` that have children and expands those above. Fire `node_collapsed` / `node_expanded` (bulk calls: one `nodes_collapsed` event). |
| `graph.setNodeDraggable(id, draggable)` | Pin or unpin. Fires `node_draggable_changed`. |
| `graph.fit(padding?)`, `zoomTo(zoom, point?)`, `centerOn(node_id)`, `getViewport()`, `setViewport({ x, y, zoom })` | Viewport. `x`/`y` are the graph point at the container's top-left. Fire `viewport_changed`. Not saved. |
| `graph.getEdgeStyle(edge_id)`, `getTreeEdgeStyle(child_id)` | How an edge is drawn: its resolved style (named, inline, layer and default styles merged) with the `routing` and `dash` in effect (`dash` `"solid"` when none); `null` for an unknown or hidden edge. |
| `graph.getView()` | A copy of the view settings (`view` in the data). |
| `graph.getNode(id)`, `getEdge(id)`, `getNodeShape(id)` | A copy of a node's or extra edge's data (`null` for an unknown id); the shape the node is drawn with and its options in effect (data, defaults and CSS merged), `{ name, options }`, `null` for an unknown or hidden node. |
| `graph.getNodeBox(id)` | `{ x, y, width, height }` of the frame in graph coordinates, plus `client` (the same in client coordinates), measured; `null` for an unknown or hidden node. |
| `graph.targetAt(x, y)`, `highlightTarget(target \| null)` | Hit test and highlight for drops from outside. |
| `graph.select(node_id, add?)`, `selectEdge(edge_id, add?)`, `selectTreeEdge(child_id, add?)`, `unselect...`, `clearSelection()`, `getSelectedNodes()`, `getSelectedEdges()`, `getSelectedTreeEdges()` | Selection, as in the timeline. A tree edge is named by its child node's id; its style is the child's `parent_edge.style` (`updateNode`). |
| `graph.isDragging()` | Whether the user is dragging a node, a block or the background right now. |
| `graph.toSVG()` | The view as a standalone SVG string: frames and edges as SVG, bodies and labels as `<foreignObject>` HTML with the computed styles inlined. **TBD:** a plain-text fallback for tools that don't render `foreignObject`. |
| `graph.whenSaved()` | Resolves when every change so far has been answered by the backend. |
| `graph.on(event, handler)` | Change events: `node_added`, `node_updated`, `node_moved`, `nodes_moved`, `node_reparented`, `node_reordered`, `node_removed`, `node_collapsed`, `node_expanded`, `nodes_collapsed`, `node_draggable_changed`, `edge_added`, `edge_updated`, `edge_removed`, `layer_changed`, `view_updated`, `layout_changed`, `layout_reset`, `layout_frozen`, `viewport_changed`, `dragging_started`, `dragging_ended` (`kind`: `node`, `pan`, `edge_end` or `edge_segment`), `save_failed` (`{ action, node_id?, edge_id?, error }`, after the rollback). Returns an unsubscribe function. |
| `graph.attachEvent(name, handler)`, `detachEvent(id)` | User events: `onNodeClick (node_id, event)`, `onNodeDblClick`, `onEdgeClick (edge_id, event)`, `onBackgroundClick (point, event)`, `onNodeSelected (node_ids)`, `onEdgeSelected (edge_ids)`, `onTreeEdgeClick (child_id, event)`, `onTreeEdgeSelected (child_ids)`. In a `function` handler `this` is the view. |
| `escapeHtml(value)`, `fillTemplate(template, item)` | Exported helpers, also on the global `graph`. |

## REST API

Optional, as in the timeline: `graph.init("graph_here", { api_url })`. Paths are relative to `api_url`, bodies are JSON in the data format, every change carries the `version` the client last saw (a query parameter for `DELETE`), and every **200** returns the new `version`. **404**: unknown view, node or edge. **409**: stale `version` or an id in use; the body is the current view and the client re-renders from it. **422**: invalid values, as `parse()` would reject them. Full spec: [docs/api/openapi.yaml](docs/api/openapi.yaml).

| Call | Body | 200 returns | Sent by |
|------|------|-------------|---------|
| `GET /views/{view_id}` | | the whole view, with `version` | `load` |
| `PATCH /views/{view_id}` | only what changes: `name`, `layout`, `labels`, `template`, `node_style`, `edge_style`, the boolean settings (`edge_handles`, `reparent`, ...), `height`, `zoom`, `link_layers` (only `visible` per layer in the first version) | `{ version, view }` | `setLayout` (root), `setLayerVisible`, `updateView` |
| `POST /views/{view_id}/nodes` | `{ node, index? }` | `{ version, node }` | `addNode` |
| `PATCH /views/{view_id}/nodes/{node_id}` | only what changes, including `parent` + `index`, `layout`, `arrange`, `collapsed`, `offset`, `position`, `draggable` | `{ version, node }` | `updateNode`, `moveNode`, `reparentNode`, `moveNodeInOrder`, `setLayout` (node), `collapse`, `setNodeDraggable` |
| `PATCH /views/{view_id}/nodes` | `{ nodes: [{ id, ...patch }] }` | `{ version, nodes }` | `moveNodes`, `resetLayout`, `freezeLayout`, `collapseToDepth`, multi-node drags |
| `DELETE /views/{view_id}/nodes/{node_id}?children=remove\|lift` | | `{ version, removed, edges, nodes }` (`nodes`: lifted children) | `removeNode` |
| `POST /views/{view_id}/edges` | `{ edge }` | `{ version, edge }` | `addEdge` |
| `PATCH /views/{view_id}/edges/{edge_id}` | only what changes (including `layer`) | `{ version, edge }` | `updateEdge` |
| `DELETE /views/{view_id}/edges/{edge_id}` | | `{ version }` | `removeEdge` |

Client behavior, as in the timeline (`save` in `view.ts`): applied at once, sent one at a time in order, rolled back on error together with everything queued after it (`save_failed`), re-rendered from the body on 409. Returned nodes and edges replace the local ones when nothing else is waiting. Styles, templates and named layouts aren't edited through the API in the first version (**TBD**). [examples/rest.html](examples/rest.html) runs the client against a mock server in the page (300 ms latency, a request log, a switch to fail the next change with 500, a button to make the next one a 409), which applies the model's own edit functions from the global `graph` and validates with `GraphModel.parse`.

## Implementation notes

- **Hierarchy** (`layout/hierarchy.ts`): each subtree is laid out into its own bounding box and siblings are placed box to box; there is no contour compaction (Reingold–Tilford), so wide subtrees don't interleave. Simple and very stable when nodes are added. **TBD:** compaction if trees get too wide.
- **Network** (`layout/network.ts`): Fruchterman–Reingold forces on the gaps between boxes (attraction gap²/k, repulsion k²/gap), with repulsion fading out at 4 × `link_distance` so far-apart parts don't push each other away, a pull to the center, cooling, then overlap removal. O(n²) per step.
- **Measuring** goes through the `Measurer` interface in `render.ts`; `domMeasurer` adds 1 px to `offsetWidth`, which rounds down, so text doesn't wrap when the body gets exactly its width. `frameSize` in `shapes.ts` scales the frame until the content box fits, then grows it step by step for shapes whose content box isn't proportional.
- **Tests:** `src/test-utils.ts` has a text-length `Measurer`, `makeView`, and pointer helpers (`click`, `drag`) that drive `drag.ts` through real `pointerdown` / `pointermove` / `pointerup` events in jsdom.
- **Checking in a browser:** the examples load `dist/graphview.js`, so after `npm run build` they open directly from disk (`file://`), which is what a headless browser script needs.
