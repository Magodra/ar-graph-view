# Changelog

All notable changes to `ar-graph-view`. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).


## Unreleased

First version (0.1.0): the component as designed in CLAUDE.md.

### Added

- **Graph view.** `GraphView` (and the default instance `graph` from a script tag): `parse()`, `load()`, `serialize()`, rendering of nodes and edges with pan, zoom and fit, selection, click and selection events. Framework-free TypeScript with no runtime dependencies; ES module, UMD bundle (global `graph`), stylesheet and type declarations.
- **Layouts.** Hierarchy (four directions; children in a row, a column or a grid; options per depth with `below_level`), network (force-directed, deterministic for a `seed`) and manual layouts, with the presets `tree`, `org`, `wbs`, `list`, `grid`, `network` and `manual`, and named layouts in `layouts`.
- **Layouts inside layouts.** A node's own `layout` lays out its descendants as a block that the outer layout treats as one box. Blocks nest and mix types. A node's layout is strict by default: the block keeps its shape and moves as a whole.
- **Moving nodes.** Drags are stored in the data: as `offset` in hierarchies (the subtree moves along), as `position` in networks and manual layouts. The first drag in a network stores every position (`freeze: "on_drag"`). `moveNode()`, `moveNodes()`, `resetLayout()`, `freezeLayout()`; `draggable: false` pins a node; reparenting by drag with `view.reparent`.
- **Node shapes and styles.** `rect`, `rounded`, `pill`, `circle`, `ellipse`, `diamond`, `hexagon`, `octagon` and `none`, with the body in each shape's content box and edges ending on the outline. Named and inline styles (`styles.nodes`), turned into `--grv-*` custom properties, so CSS classes can style nodes too, shape included.
- **Your own shapes.** `GraphView.registerShape(name, { polygon | path, contentBox, boundary, aspect, options })` adds node shapes, with their own style options, usable from the data and from CSS. See `examples/custom-shapes.html` (a star, a tag and a cloud); the star's test cases are in `src/shapes.test.ts`.
- **Templates.** Node bodies from `{{placeholder}}` string templates stored with the data (`templates`), or from functions (`graph.templates.bodies`, `node_body`). Class templates `node_class`, `edge_class`, `label_class`; `tooltip_text`.
- **Labels outside the frame** at eight positions (`top_left` ... `bottom_right`), set per view, style or node, for example the id at the top left and a score at the bottom right. They take space in the layout.
- **Edges.** Styles (`styles.edges`) with color, width, dashes, `straight`, `orthogonal` or `curved` routing, and arrows at either end (`arrow`, `open`, `diamond`, `open_diamond`, `circle`, `bar`). Tree edges drawn as an org-chart bus, or a spine for columns. Edge labels. Parallel edges spread apart.
- **Link layers.** Edges belong to a layer (`edge.layer`, declared in `link_layers`), with its own style, visibility and the layout types that show it; the parent links are the layer `tree`. A network layout's `links` picks the layers that pull. So a WBS can show its breakdown as a hierarchy and another set of links when shown as a network. `setLayerVisible()`, `getLayers()`.
- **Built-in menu.** With `controls: true`: a node menu (⋯ or right-click) to add a child or sibling, rename in place, link to another node on a layer, collapse, reset the position and delete; an edge menu; a view menu with layout, layers, reset and fit; zoom buttons; keyboard commands (Tab, Enter, F2, Delete, arrows). `new_node` gives the data for new nodes, `templates.node_menu` / `edge_menu` / `view_menu` change the items, `texts` translates them.
- **Querying nodes.** `getNode(id)` returns a copy of a node's data; `getNodeShape(id)` the shape it's drawn with and its options in effect, from the data, the shape's defaults or CSS. `examples/custom-shapes.html` uses them: its points and inner-radius inputs follow the selected star and change only that star, a Shape menu changes the selected node's shape, and nodes added with the menu get the shape picked under New nodes (a star by default, through `new_node`).
- **Hanging children.** The hierarchy arrangements `both`, `left` and `right` hang a parent's children from a line down from it: on both sides (alternating), only left or only right, as in organization charts. `setLayout("both", id, { children: true })` sets the arrangement of one node's own children only, overriding the layout (stored as the node's `arrange`; `null` for the layout's). `examples/org-chart.html` has buttons for the selected person: Default, Standard, Both, Left hanging, Right hanging.
- **Collapsing.** Toggles on nodes with children; `collapse()`, `expand()`, `toggle()`, `expandAll()`, `collapseToDepth()`.
- **Editing API** with events: `addNode()`, `updateNode()`, `reparentNode()`, `moveNodeInOrder()`, `removeNode()` (children removed or lifted), `addEdge()`, `updateEdge()`, `removeEdge()`, `setLayout()`. Every edit is validated like `parse()`; an invalid one changes nothing.
- **REST backend.** With `api_url`, every change is saved through the REST API (`docs/api/openapi.yaml`): optimistic, one request at a time, rolled back on error (`save_failed`), re-rendered from the server's copy on 409. `whenSaved()`.
- **React component.** `import { Graph } from "ar-graph-view/react"`.
- **SVG export.** `toSVG()`.
- **Documentation and examples.** Getting started, user guide, developer guide, REST API spec; `basic.html`, `wbs.html`, `org-chart.html`, `network.html`, `mixed.html`, `shapes.html`, `custom-shapes.html`.
