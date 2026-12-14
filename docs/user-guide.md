# User guide

![A work breakdown structure: a project, four phases across, work packages in columns below them, with codes, owners, costs and dashed dependency links](images/wbs.svg)

## Concepts

| Term | Meaning |
|------|---------|
| **Node** | One item in the graph. A node can have a `parent`; the parent links make a hierarchy (a forest: several top-level nodes are fine). |
| **Edge** | An extra link between two nodes (`from`, `to`), such as a dependency. The links from nodes to their parents are drawn as edges too (*tree edges*), but aren't listed in `edges`. |
| **Layout** | How nodes are placed: `hierarchy`, `network`, `manual` or `activity_network`, with options, or a preset such as `org` or `wbs`. |
| **Block** | A part of the graph that one layout places. The whole graph is the root block (`view.layout`); a node with its own `layout` makes its descendants a sub-block. |
| **Frame** | The node's outline: a shape such as a rectangle or octagon. |
| **Body** | What's inside the frame, from a template. |
| **Labels** | Text outside the frame, at its corners and sides. |

## Data format

```js
graph.parse({
    view: { name: "Example", layout: "org", labels: { top_left: "{{id}}" } },
    styles: {
        nodes: { lead: { shape: "octagon", fill: "#e8f0fe" } },
        edges: { link: { dash: "dashed", target_arrow: "arrow" } }
    },
    templates: { person: "<b>{{text}}</b><div>{{title}}</div>" },
    nodes: [
        { id: 1, text: "Kim Berg", title: "CEO", style: "lead", template: "person" },
        { id: 2, parent: 1, text: "Ola Dahl", title: "CTO", template: "person" }
    ],
    edges: [
        { id: "e1", from: 2, to: 1, style: "link", text: "advises" }
    ]
});
```

Any attribute on a node that the view doesn't know (here `title`) is yours: it's kept, returned by `serialize()`, and can be shown by templates. The sibling order of nodes is their order in `nodes`.

`parse()` throws on invalid data, such as an unknown parent, a parent cycle or an unknown style name. The full list is in [CLAUDE.md](../CLAUDE.md#data-format).

## Layouts

Set the layout of the whole graph with `view.layout`, or later with `graph.setLayout(layout)`.

### Presets

| Preset | Result |
|--------|--------|
| `tree` | Top-down tree, children side by side. |
| `org` | Organization chart: like `tree`, but people without reports are stacked in a column under their manager, which keeps wide teams narrow. |
| `wbs` | Work breakdown structure: the top two levels across, work packages below them as columns. |
| `list` | An indented outline, like a file tree: children stacked under their parent, shifted right. |
| `grid` | Children in a grid of three columns under their parent. |
| `network` | Force-directed: linked nodes pull together, all nodes push apart. |
| `manual` | Nodes where you (or the user) put them. |
| `activity_network` | An activity (precedence) network: tasks in columns by how many tasks come before them, left to right. |

A preset can be adjusted: `{ preset: "org", level_gap: 64 }`.

### Hierarchy

![An organization chart: executives as octagons, people with initials and titles, an assistant beside the chief executive, teams in columns](images/org-chart.svg)

```js
graph.setLayout({
    type: "hierarchy",
    direction: "right",     // down (default), up, right, left
    children: "row",        // row (default), column, grid, both, left, right
    leaves: "column",       // arrangement for nodes whose children are all leaves
    columns: 2,             // for grid
    indent: 24,             // for column; for both, left, right: the gap to the line
    align: "center",        // center (default) or start: the parent over its children
    level_gap: 48, sibling_gap: 16, subtree_gap: 32,
    routing: "orthogonal",  // tree edges: orthogonal (default), straight, curved
    below_level: { 2: { children: "column" } }   // other options from depth 2 down
});
```

Outside labels take space in the layout, so they don't overlap neighbors (`view.labels_in_layout: false` turns that off).

The arrangements, described for `direction: "down"` (they turn with the direction):

| `children` | Children |
|------------|----------|
| `row` | Side by side on the next level, joined by a bus. |
| `column` | Stacked under the parent, shifted right by `indent`, joined by a line along the left. |
| `grid` | In `columns` columns under the parent. |
| `both` | Hanging from a line down from the parent's center, alternating left and right (a row per pair). |
| `left`, `right` | Hanging from that line, all on its left or all on its right ("left hanging", "right hanging"). |

For hanging children, each child's whole subtree sits `indent` away from the line.

#### One node's children

`setLayout` with `{ children: true }` overrides the layout for one node's own children only (its grandchildren follow the layout again), in a hierarchy block. It takes an arrangement name, or `null` for the layout's, and is stored as the node's `arrange`:

```js
graph.setLayout("both", "cso", { children: true });   // the sales team on both sides of a line
graph.setLayout(null, "cso", { children: true });     // back to the chart's layout
```

Unlike a node's own layout (`setLayout("list", "it")`), this doesn't start a block, so the children still move one by one. It fires `layout_changed` with `children: true`. See [examples/org-chart.html](../examples/org-chart.html), which has buttons for it.

#### Assistants

`assistant: true` on a node places it as an assistant of its parent, as in an organization chart: beside a line down from the parent, `indent` away, in a band between the parent and its other children. Several assistants alternate left and right; when the other children are a column (the `org` preset's leaves), the assistants go right of the line so they don't cross the column's line. Change it with `graph.updateNode(id, { assistant: true })` (`null` to clear). It applies in hierarchy blocks; elsewhere the node is placed like any other. See [examples/org-chart.html](../examples/org-chart.html).

### Network

![A system map laid out as a network: services as circles, data stores as hexagons, external systems as diamonds, with arrows and labels](images/network.svg)

```js
graph.setLayout({ type: "network", link_distance: 120, repulsion: 1, iterations: 300, seed: 1 });
```

Both the tree edges and the extra edges pull in a network layout. The layout is deterministic: the same data and `seed` always give the same picture. Nodes with a stored `position` stay there and the others are placed around them.

### Manual

Nodes are drawn at their `position`. Nodes without one are put in a grid beside the others until the user moves them.

### Activity network

![An activity network: tasks in columns by their predecessors, with links turning between the columns](images/activity-network.svg)

For project plans drawn as a network of tasks. The links of one or more link layers say which task comes before which; each task goes in the column after its latest predecessor, so tasks without predecessors are in the first column, each on a row of its own. A task stays on the row of its predecessor when that place is free, so a chain of tasks reads along one row, and branches open rows below. Links run along the row and turn in the gap before the next column. A link that skips columns keeps a free row to run along: when a task is in its way, the link drops to the first free row right after its source, and the tasks below make room. Where several links turn in the same gap between columns, each gets its own lane, so their vertical stretches don't overlap; links from the same task, or into the same task, on the same layer share theirs. Links of different layers leave and enter a task at different points (links on the same layer share theirs). The lanes are ordered so the links don't cross: of two links going down through a gap, the one going to the higher row turns nearer its target.

```js
graph.setLayout({
  type: "activity_network",
  links: ["deps"],        // the layers that order the tasks; default: every layer shown in this layout
  direction: "right",     // the default; also "down", "left", "up"
  level_gap: 40,          // between columns (default 48)
  sibling_gap: 24         // between rows (default 16)
});
```

Parent links count too while the `tree` layer is shown, from parent to child. A link that would close a cycle is ignored. Dragging a task stores an `offset`, as in a hierarchy; `resetLayout()` puts it back. See [examples/activity-network.html](../examples/activity-network.html).

### Layouts inside layouts

![A network of departments, each drawn as its own small hierarchy](images/mixed.svg)

Give a node a `layout` and its descendants are laid out by it, as a block inside the outer layout:

```js
nodes: [
    { id: "it", parent: "ceo", text: "IT", layout: "list" },   // IT's people as an outline
    ...
]
```

The outer layout treats the whole block as one box. Blocks nest to any depth, and the types can mix: a network of systems where each system shows its parts as a tree, or an org chart where one department is a grid.

A node's layout is **strict** by default: the block keeps its arrangement, and dragging any node in it moves the whole block. `{ preset: "list", strict: false }` lets the user move the nodes inside it too. The root layout is not strict by default; `{ preset: "org", strict: true }` locks it.

Name layouts you reuse in `layouts`:

```js
layouts: { team: { preset: "list", strict: true, indent: 16 } },
nodes: [ { id: "dev", text: "Development", layout: "team" }, ... ]
```

## Moving nodes

Users drag nodes to arrange the graph their way. The arrangement is stored in the data, so `serialize()` and the REST API keep it.

- **In a hierarchy or an activity network**, a move is stored as the node's `offset` from where the layout put it, and the node's subtree moves with it. Because it's relative, the arrangement survives when nodes are added elsewhere.
- **In a network or manual layout**, a move is stored as the node's `position`. In a network, the first drag stores the position of every node in that block (`freeze: "on_drag"`, the default), so nothing else moves; with `freeze: "never"` the other nodes rearrange around the dragged one.
- **In a strict block**, the whole block moves.
- Selected nodes move together.
- `draggable: false` pins a node. Escape cancels a drag.

`graph.resetLayout()` clears all moves (or `resetLayout(id)` those in one subtree), and `graph.freezeLayout(id?)` stores the current positions of a network block. Both are saved as one change.

Each layout keeps its own data (`offset` for hierarchies, `position` for networks), so switching layouts back and forth keeps the user's arrangement for each.

### Changing the hierarchy

With `view.reparent: true`, holding a dragged node over another node for a moment highlights it, and dropping there makes it the new parent (`node_reparented`). From code: `graph.reparentNode(id, parent)` and `graph.moveNodeInOrder(id, index)`.

### Collapsing

Nodes with children get a toggle (turn off with `view.collapsible: false`). A collapsed node shows the number of hidden nodes. From code: `collapse(id)`, `expand(id)`, `toggle(id)`, `expandAll()`, `collapseToDepth(2)`. The state is stored as `collapsed: true` on the node.

## Node shapes and styles

### Shapes

![Every node shape, dash style and arrow](images/shapes.svg)

`rect`, `rounded`, `pill`, `circle`, `ellipse`, `diamond`, `hexagon`, `octagon`, or `none` (no frame), plus [your own](#your-own-shapes). See [examples/shapes.html](../examples/shapes.html). The body is placed inside the shape's content box, so text in a circle or diamond stays inside the outline, and edges end at the outline itself.

### Your own shapes

![Registered shapes: stars, tags and clouds](images/custom-shapes.svg)

Register a shape before loading data that uses it. A polygon is enough; the view works out where edges meet it:

```js
graph.GraphView.registerShape("star", {
    polygon(w, h, { points, inner }) {                 // corners, in frame coordinates
        const R = Math.min(w, h) / 2, r = R * inner, corners = [];
        for (let i = 0; i < points * 2; i++) {
            const a = -Math.PI / 2 + (i * Math.PI) / points, d = i % 2 ? r : R;
            corners.push([w / 2 + d * Math.cos(a), h / 2 + d * Math.sin(a)]);
        }
        return corners;
    },
    contentBox(w, h, { points, inner }) {               // where the body goes
        const s = (Math.min(w, h) / 2) * inner * Math.cos(Math.PI / points) * Math.SQRT2;
        return { x: (w - s) / 2, y: (h - s) / 2, width: s, height: s };
    },
    aspect: 1,                                          // stays as wide as it is high
    options: { points: 5, inner: 0.5 }                  // extra style properties, with defaults
});

graph.parse({ ..., nodes: [ { id: 1, text: "Award", style: { shape: "star", points: 6 } } ] });
```

| Part | Meaning |
|------|---------|
| `polygon(w, h, options)` or `path(w, h, options)` | The outline: corners, or SVG path data. |
| `contentBox(w, h, options)` | Where the body goes; default the whole frame. |
| `boundary(w, h, dx, dy, options)` | Where a line from the center in direction `(dx, dy)` leaves the outline. Computed for polygons; required with `path`. |
| `aspect` | A fixed width/height ratio. |
| `options` | Extra style properties and their defaults; in CSS `--grv-shape-<name>`. |

`GraphView.registerShape` (`graph.GraphView.registerShape` from a script tag) registers for every view; `view.registerShape` for one view, and `graph.registerShape` for the default instance (for every view when called before `init`). Built-in names can't be replaced. See [examples/custom-shapes.html](../examples/custom-shapes.html).

`getNodeShape(id)` tells which shape a node is drawn with and the options in effect, whether they come from the data, the shape's defaults or CSS: `{ name: "star", options: { points: 6, inner: 0.5 } }` (`null` for an unknown or hidden node). The example uses it to show the selected star's options in its inputs, and changes only that star with `updateNode(id, { style })`.

### Styles

Define named styles in `styles.nodes` and use them by name, inline, or both:

```js
styles: {
    nodes: {
        default: { shape: "rounded", padding: 8 },          // used by every node
        manager: { shape: "octagon", fill: "#e8f0fe", stroke: "#3367d6", stroke_width: 2 },
        vacant:  { dash: "dashed", fill: "transparent", color: "#57606a" }
    }
},
nodes: [
    { id: 1, text: "Head of sales", style: "manager" },
    { id: 2, parent: 1, text: "Open position", style: ["manager", "vacant"] },
    { id: 3, parent: 1, text: "Lee", style: { fill: "#dafbe1" } }
]
```

Properties: `shape`, `width`, `height`, `min_width`, `min_height`, `max_width`, `padding`, `radius` (`rounded`), `corner` (`hexagon`, `octagon`), `fill`, `stroke`, `stroke_width`, `dash` (`solid`, `dashed`, `dotted`, or a dash array such as `"6 3"`), `shadow`, `color`, `font_size`, `template`, `labels`, `label_gap`, `overflow`, `class`.

Without `width` and `height` the frame fits its body, up to `max_width` (default 240 px; longer text wraps).

### Styling with CSS

Styles become CSS custom properties on the node element, so CSS can do the same:

```css
.grv-node.critical {
    --grv-shape: octagon;
    --grv-node-fill: #ffebe9;
    --grv-node-stroke: #cf222e;
    --grv-node-stroke-width: 2px;
}
```

and the class can come from the data (`style: { class: "critical" }`) or from a template:

```js
graph.templates.node_class = (node) => node.status === "late" ? "critical" : "";
graph.render();
```

Values set in the data win over CSS classes. The shape and shape options can come from CSS; sizes and padding come from the data.

## Templates

### Body templates

A template gives the body of a node. String templates can live in the data, so they're stored and loaded with it:

```js
templates: {
    wbs: `<div class="name">{{text}}</div>
          {{#owner}}<div class="owner">{{owner}}</div>{{/owner}}
          <div class="bar"><span style="width: {{progress}}%"></span></div>`
},
view: { template: "wbs" }        // for every node; or per node: template: "wbs"
```

- `{{path}}` is the node's value, HTML-escaped (`{{text}}`, `{{owner.name}}`); a missing value is empty.
- `{{#path}}...{{/path}}` shows its content only when the value is set and not `false`, `0` or `""`.

That's all string templates do. For anything else use a function:

```js
graph.templates.bodies.person = (node) => {
    const el = document.createElement("div");
    el.className = "person";
    el.innerHTML = `<img src="${escapeHtml(node.photo)}" alt=""><b>${escapeHtml(node.text)}</b>`;
    return el;
};
// or one function for every node; return undefined to fall back to the node's template:
graph.templates.node_body = (node, info) => info.collapsed ? `<b>${escapeHtml(node.text)}</b> (+${info.children})` : undefined;
```

Function templates return an HTML string or a DOM node; escape untrusted text with `escapeHtml` (also `graph.escapeHtml`). Named functions in `bodies` must be set before `parse()`, since an unknown template name is an error. Buttons, links and form fields in a body work without starting a drag.

### Tooltips

A node's or edge's `tooltip` field, or `templates.tooltip_text(item, kind)` (`kind` `"node"` or `"edge"`, plain text), gives the browser's own tooltip. For richer tooltips, as in the timeline view, set `tooltip_content` or `tooltip_class`: the view then draws its own tooltip (`.grv-tooltip`), next to the pointer:

```js
graph.templates.tooltip_content = (item, kind) =>
    kind === "node" ? `<b>${escapeHtml(item.text)}</b><br>${escapeHtml(item.owner)}` : undefined;   // undefined: the text
graph.templates.tooltip_class = (item, kind) => (item.status === "late" ? "tip-late" : "");
```

`tooltip_content` returns HTML or a DOM node, `""` or null for none, or `undefined` for the plain text (`tooltip_text` or `tooltip`). The tooltip hides while dragging, over controls, and when an item is pressed. Style it with `.grv-tooltip` and the classes from `tooltip_class`. See [examples/network.html](../examples/network.html).

### Labels outside the frame

```
 top_left        top        top_right
          ┌─────────────────┐
   left   │      body       │   right
          └─────────────────┘
 bottom_left    bottom    bottom_right
```

Each label is a string template, set for the whole view, per style or per node (`null` removes one):

```js
view:   { labels: { top_left: "{{id}}" } },                          // id above every node, at its left edge
styles: { nodes: { scored: { labels: { bottom_right: "Score: {{score}}" } } } },
nodes:  [ { id: "A-17", text: "Review", style: "scored", score: 87, labels: { top: "{{phase}}" }, phase: "QA" } ]
```

Labels are styled with `.grv-label` and `.grv-label--top-left` etc. (`--grv-label-color`, `--grv-label-font-size`). `graph.templates.node_label(node, position, info)` overrides any label from code.

## Edges

```js
styles: {
    edges: {
        tree:       { stroke: "#8c959f" },                           // links to parents
        dependency: { stroke: "#cf222e", dash: "dashed", routing: "curved", target_arrow: "arrow" },
        reports:    { dash: "dotted", target_arrow: "open" }
    }
},
edges: [ { id: "d1", from: "1.1", to: "1.2", style: "dependency", text: "FS" } ]
```

| Property | Values |
|----------|--------|
| `stroke`, `stroke_width` | Color and width. |
| `dash` | `solid`, `dashed`, `dotted`, or a dash array. |
| `routing` | `straight`, `orthogonal`, `curved`. |
| `source_arrow`, `target_arrow` | `none`, `arrow`, `open`, `diamond`, `open_diamond`, `circle`, `bar`. |
| `class` | Extra CSS classes. |

Tree edges use the `tree` style; a node's `parent_edge: { style, text }` changes its own link to its parent. In hierarchies, orthogonal tree edges are drawn as the familiar org-chart bus (or a spine for column arrangements).

Edges are edited from code with `addEdge`, `updateEdge` and `removeEdge` (any field but `id` can change, `from` and `to` included; `null` clears), or by the user with the [built-in menu](#built-in-menu): the node menu's **Link** item (or `graph.startLink(node_id, layer)` from a host button) and the edge menu. To change one style property of an edge and keep its named style, put it in an inline part after the name:

```js
graph.updateEdge("d1", { style: ["dependency", { stroke: "#1a7f37", target_arrow: "diamond" }] });
graph.updateEdge("d1", { from: "1.2", to: "1.1" });   // reverse it
```

`getEdgeStyle(id)` gives the style the edge is drawn with (named, layer, inline and default styles merged, with its `routing` and `dash`). See [examples/edges.html](../examples/edges.html): an editor for the selected edges (text, layer, connection, line, color, width, arrows, reverse, delete) and a button that links from the selected node.

### Link layers

One graph can hold several sets of links, each a layer with its own style and visibility. A WBS, for example, has its breakdown (the parent links), dependencies, and a set of links that only matter when it's shown as a network:

```js
link_layers: {
    tree:     { text: "Breakdown", layouts: ["hierarchy"] },             // parent links: not in a network
    deps:     { text: "Dependencies", style: "dependency" },              // everywhere
    handoffs: { text: "Hand-offs", style: "handoff", layouts: ["network"] }
},
edges: [
    { id: "d1", layer: "deps", from: "1.1.3", to: "1.2.1" },
    { id: "h1", layer: "handoffs", from: "1.1.1", to: "1.1.3" }
]
```

- `tree` (the parent links) and `links` (edges without a `layer`) always exist; declare them to change their settings.
- `layouts` lists the layout types that show the layer (default all), `visible: false` hides it everywhere, and `style` is the default style of its edges.
- A network layout is pulled by the links it shows, or by the layers you name: `{ type: "network", links: ["deps", "handoffs"] }`. A hierarchy always uses the parent links.
- `graph.setLayerVisible("deps", false)` hides a layer (saved), and the built-in menu has a checkbox per layer. `getLayers()` lists them.

See [examples/wbs.html](../examples/wbs.html).

## Viewport

| Do | How |
|----|-----|
| Pan | Drag the background, or the wheel. |
| Zoom | Ctrl+wheel or pinch; `init(..., { wheel: "zoom" })` makes the plain wheel zoom. |
| Fit | `graph.fit()`; done after loading unless `view.fit: false`. |
| From code | `zoomTo(1.5)`, `centerOn(id)`, `getViewport()`, `setViewport({ x, y, zoom })`. |

With `controls: true` the view shows zoom and fit buttons. The viewport isn't saved; store `getViewport()` yourself if you want it back.

### Minimap

`controls: { minimap: true }` (with `setControls` too) adds a minimap in the bottom right corner: the whole graph small, each node in its shape and fill, the edges as thin lines, and the part on screen outlined. Press or drag in it to move the view there. It's left out of `controls: true`, since it covers a corner of the graph, and out of `toSVG()`. Its size comes from `--grv-minimap-width` and `--grv-minimap-height` (default 180 × 120 px); see [examples/network.html](../examples/network.html) and [examples/org-chart.html](../examples/org-chart.html).

## Events

```js
graph.on("node_moved", ({ node_id, offset, position }) => save(node_id, { offset, position }));
graph.attachEvent("onNodeClick", function (id, e) { console.log(this.serialize().nodes.find((n) => n.id === id)); });
```

Change events: `node_added`, `node_updated`, `node_moved`, `nodes_moved`, `node_reparented`, `node_reordered`, `node_removed`, `node_collapsed`, `node_expanded`, `nodes_collapsed`, `node_draggable_changed`, `edge_added`, `edge_updated`, `edge_removed`, `layer_changed`, `view_updated`, `layout_changed`, `layout_reset`, `layout_frozen`, `viewport_changed`, `dragging_started`, `dragging_ended`, `save_failed`.

User events: `onNodeClick`, `onNodeDblClick`, `onEdgeClick`, `onTreeEdgeClick`, `onBackgroundClick`, `onNodeSelected`, `onEdgeSelected`, `onTreeEdgeSelected`.

### Selection

Click a node or edge to select it, Ctrl+Click (Cmd+Click) to add or remove one, click the background to clear. `getSelectedNodes()`, `select(id, add?)`, `clearSelection()`. `view.selection: false` turns it off.

The links from nodes to their parents (tree edges) can be selected too. They have no id of their own, so they are named by the child node's id: `getSelectedTreeEdges()`, `selectTreeEdge(child_id, add?)`, events `onTreeEdgeClick` and `onTreeEdgeSelected`. A tree edge's style is stored on the child, so changing it is a node update:

```js
for (const id of graph.getSelectedTreeEdges()) graph.updateNode(id, { parent_edge: { style: "bold" } });
for (const id of graph.getSelectedEdges()) graph.updateEdge(id, { style: "bold" });
```

`getEdgeStyle(edge_id)` and `getTreeEdgeStyle(child_id)` tell how an edge is drawn, defaults included: the resolved style with `routing` (`straight`, `orthogonal`, `curved`) and `dash` (`solid`, `dotted`, `dashed`, or a dash array) always set.

See [examples/org-chart.html](../examples/org-chart.html): its **Connection** menu sets `routing` (Straight, Elbow for `orthogonal`, Curved) and its **Line style** menu sets `dash` (Solid, Dotted, Dashed, as CSS `border-style` names them) for the selected connections, each in the connection's inline style, so the other setting and its named style stay.

### Moving edge ends

With `view.edge_handles: true` (or `graph.updateView({ edge_handles: true })`), a selected edge shows a small circle at each end. Drag one around its node to choose where the edge attaches there; double-click it to let that end face the other node again; Escape cancels a drag. The place is stored as the edge's `source_anchor` / `target_anchor` (for a link to a parent: in the node's `parent_edge`), a point in the node's frame from -1 to 1 on each axis:

```js
graph.updateEdge("r1", { source_anchor: { x: 1, y: 0 } });   // leave from the middle of the right side
graph.updateNode("s1", { parent_edge: { target_anchor: { x: 0, y: -1 } } });   // reach s1 at the top
```

Elbow edges with anchored ends leave and enter square to the sides and go around the nodes when they have to; curved edges leave square to the sides too.

### Moving edge segments and bends

![A release process with elbow, straight and curved edges, some with moved segments and bends](images/edges.svg)

With `edge_handles` on, a selected elbow (`orthogonal`) edge, extra or tree, also shows a small dot in the middle of each segment (not on very short ones). Drag it to move that segment across: a vertical segment sideways, a horizontal one up or down. The segments before and after it stretch to follow. An end segment slides along its node's side, but not past it; moving it frees that end's anchor. Escape cancels; double-click a dot to let the edge be routed automatically again. Events: `dragging_started` / `dragging_ended` with `kind: "edge_segment"`.

Hold the **detour key** (Shift by default) and those dots turn into hollow "add" dots: dragging one then pulls the middle of its segment out into a three-sided detour (out, along, back; a third of the segment wide, 16 to 120 px), leaving the rest of the segment where it was. Set the key with `init(..., { detour_key: "alt" })` or `graph.setDetourKey("alt")`: `"shift"`, `"ctrl"`, `"alt"`, `"meta"` (⌘ or the Windows key), or `"none"` to turn it off (React: the `detourKey` prop). On a Mac, Ctrl+click opens the context menu, so `ctrl` is a poor choice there.

The path's corners are stored as the edge's `bends` (for a tree edge in the node's `parent_edge`), each `{ x, y }` relative to the middle between the two nodes' frame centers. So when the layout moves both nodes (a node added above them, for example), the route moves along; when only one moves, it shifts by half as much. The ends leave the nodes square to a side, lined up with the first and last bend:

```js
graph.updateEdge("f6", { bends: [{ x: 100, y: 40 }, { x: -100, y: 40 }] });   // down, across, up
graph.updateEdge("f6", { bends: null });                                      // automatic again
```

A selected straight or curved edge shows a hollow dot in the middle of each piece between its ends and bends (not on very short ones), and a solid dot on each bend. Drag a hollow dot to add a bend there; drag a solid one to move its bend; double-click a solid one to remove its bend. A straight edge is drawn as straight lines through its bends; a curved one as a smooth curve through them. Either end faces its nearest bend, unless it is anchored (a curve then leaves square to the anchor's side).

Points brought in line are joined while you drag: a bend moved within a few pixels of the line between its neighbours is removed, and so is a neighbour that the move puts in line, so the two pieces on either side become one. On an elbow edge, moving a segment in line with the next parallel one (the step between them shorter than a few pixels) joins them into one straight run, where the segment you didn't move is; pulling a detour back flat removes it.

All three routings use the same `bends`, so an edge keeps its shape roughly when its routing changes: the corners of an elbow edge become the points a straight or curved one runs through. An edge drawn to a collapsed ancestor ignores them, as it does its anchors. See [examples/edges.html](../examples/edges.html).

## Built-in menu

`graph.init("graph_here", { controls: true })` gives users an editing UI without any code of yours:

| Where | Items |
|-------|-------|
| A node: hover and click **⋯**, or right-click | Add child, Add sibling before / after, Rename, Link to… (on a layer), Collapse / Expand, Reset position, Delete |
| An edge: right-click | Edit text, Move to layer, Delete |
| The view: **☰** at the top left, or right-click the background | Add node, Layout, Layers (checkboxes), Reset layout, Fit |
| Keyboard, with a node selected | Tab: add child · Enter: add sibling · F2: rename · Delete: delete · arrows: move the selection (editing keys only when their menu item is there and enabled) |

A new node opens its name for editing at once. Deleting a node with children asks whether to delete them too or keep them under the node's parent. Every item goes through the normal API, so you get the same events, and with `api_url` it's saved.

### Data for new nodes

```js
graph.init("graph_here", {
    controls: true,
    new_node({ kind, parent, index, siblings }) {        // kind: "child", "sibling" or "top"
        const code = parent ? `${parent.code}.${siblings.length + 1}` : String(siblings.length + 1);
        return { id: code, code, text: "New work package" };   // null cancels; a promise is fine
    }
});
```

Without `new_node`, nodes get ids `n1`, `n2`, ... and the text "New node".

Attributes every new node should have go in the data, as `view.node_defaults`; `new_node`'s result (or the id and text above) goes over them. Change them with `updateView`, read them with `getView()`:

```js
view: { node_defaults: { title: "New position", score: 50 } }
graph.updateView({ node_defaults: { ...graph.getView().node_defaults, team: "ops" } });
```

Function templates should not fail on a new node that lacks a field: `escapeHtml(undefined)` gives an empty string.

### Changing the items

```js
graph.templates.node_menu = (node, items) => [
    ...items.filter((item) => item.id !== "delete" || !node.locked),   // no Delete on locked nodes
    { id: "details", text: "Details…", action: (node) => openDetails(node.id) }
];
```

Set `disabled: true` on an item to show it greyed out instead of removing it. For example, to let users add only children, as in the work breakdown structure example:

```js
const disable = (ids) => (items) => items.map((i) => (ids.includes(i.id) ? { ...i, disabled: true } : i));
graph.templates.node_menu = disable(["add_sibling_before", "add_sibling_after"]);
graph.templates.view_menu = disable(["add_node"]);              // no second top-level node either
```

The keyboard follows the node menu: Tab, Enter, F2 and Delete do nothing when their item (`add_child`, `add_sibling_after`, `rename`, `delete`) is removed or disabled.

`edge_menu(edge, items)` and `view_menu(items)` work the same. Translate the texts with `init(..., { texts: { add_child: "Legg til under", ... } })`. Pick parts with `controls: { menu: true, zoom: true, layers: false }`. Open the menus and editors from your own buttons with `openMenu({ node_id })`, `startRename(id)` and `startLink(id, layer)`.

## View settings from code

`graph.updateView(patch)` changes view settings without loading the data again, for example `updateView({ reparent: false })` or `updateView({ edge_handles: true })`. It fires `view_updated` and is saved with `PATCH /views/{id}`. The root layout and the link layers have their own calls (`setLayout`, `setLayerVisible`).

## Editing from code

All edits apply at once and return a promise that settles when saved:

```js
await graph.addNode({ id: "1.3", text: "Launch" }, { parent: "1" });
await graph.updateNode("1.3", { text: "Go live", owner: "Sam" });
await graph.addEdge({ id: "d2", from: "1.2", to: "1.3" });
await graph.removeNode("1.1", { children: "lift" });     // keep its children, under its parent
```

`getNode(id)` and `getEdge(id)` return a copy of a node's or edge's data (`null` for an unknown id), for building a patch from its current values without `serialize()`:

```js
const node = graph.getNode("1.3");
await graph.updateNode("1.3", { labels: { ...node.labels, bottom: "late" } });
```

## Saving to a REST backend

```js
graph.init("graph_here", { api_url: "https://example.com/api" });
graph.load("my-view-id");
```

Every change is sent to the [REST API](api/openapi.yaml) one at a time, with the view's `version` for optimistic concurrency. A failed save rolls the view back and fires `save_failed`; a conflict (409) re-renders from the server's copy. [examples/rest.html](../examples/rest.html) runs against a mock server in the page and logs every request; it applies the library's own edit functions (`patchNode`, `addEdgeTo`, ...), which a backend written in JavaScript can use too.

## Exporting as SVG

`graph.toSVG()` returns the graph as an SVG document string.

## Theming

Set custom properties on `.grv` or any parent:

| Property | Use |
|----------|-----|
| `--grv-bg` | Background. |
| `--grv-node-fill`, `--grv-node-stroke`, `--grv-node-stroke-width`, `--grv-node-color` | Node defaults. |
| `--grv-edge-stroke`, `--grv-edge-stroke-width` | Edge defaults. |
| `--grv-label-color`, `--grv-label-font-size` | Outside labels. |
| `--grv-selected` | Selection ring and selected edges. |
| `--grv-drop` | Drop highlight. |
| `--grv-font` | Font. |
