# ar-graph-view

A graph view for web applications: hierarchies (work breakdown structures, organization charts, trees) and networks. Framework-free TypeScript with no runtime dependencies.

![A work breakdown structure: a project, four phases across, work packages in columns below them, with codes, owners, costs and dashed dependency links](https://github.com/Magodra/ar-graph-view/raw/refs/tags/v0.3.0/docs/images/wbs.svg)

- Hierarchy and network layouts, with presets (`tree`, `org`, `wbs`, `list`, `grid`, `network`, `manual`).
- Layouts inside layouts: strict sub-hierarchies that keep their shape and move as one block.
- User-defined arrangements: dragged nodes are stored as offsets (hierarchies) or positions (networks).
- Node shapes: rectangle, rounded, pill, circle, ellipse, diamond, hexagon, octagon, or none, plus shapes you register (such as a star); styled from the data or from CSS.
- Node bodies from templates (`{{placeholders}}` stored with the data, or functions).
- Labels outside the frame at eight positions, such as the id at the top left and a score at the bottom right.
- Styled edges: dashes, arrows, straight, orthogonal or curved routing, labels; edit them by dragging their ends, segments and bends.
- Link layers: several sets of links in one graph, each shown in the layouts you choose (for example a WBS breakdown, plus links used when it's shown as a network).
- Built-in editing menu: add children and siblings, rename, link, delete, from a node menu or the keyboard.
- Pan, zoom, fit, minimap, selection, collapse and expand, reparenting by drag; HTML tooltips.
- Optional REST backend with optimistic updates and rollback; optional React component.

**Documentation:** [getting started](https://github.com/Magodra/ar-graph-view/blob/v0.3.0/docs/getting-started.md) · [user guide](https://github.com/Magodra/ar-graph-view/blob/v0.3.0/docs/user-guide.md) · [developer guide](https://github.com/Magodra/ar-graph-view/blob/v0.3.0/docs/developer-guide.md) · [REST API](https://github.com/Magodra/ar-graph-view/blob/v0.3.0/docs/api/openapi.yaml)

## Install

```sh
npm install ar-graph-view
```

## Use it as a module

```js
import { GraphView } from "ar-graph-view";
import "ar-graph-view/graphview.css";

const view = new GraphView(document.getElementById("graph_here"));
view.parse({
    view: { name: "Example", layout: "tree" },
    nodes: [
        { id: 1, text: "Root" },
        { id: 2, parent: 1, text: "Child A" },
        { id: 3, parent: 1, text: "Child B" },
        { id: 4, parent: 2, text: "Leaf A1" },
        { id: 5, parent: 2, text: "Leaf A2" },
        { id: 6, parent: 3, text: "Leaf B1" }
    ],
    edges: [
        { id: "e1", from: 4, to: 3, text: "depends on", style: { routing: "curved" } }
    ]
});
```

Nodes form a hierarchy through `parent`; `edges` adds links outside it. The view fills its container (480 px high when the container has no height). TypeScript types are included.

## Use it from React

An optional component, for React 18 or later:

```jsx
import { useRef, useState } from "react";
import { Graph } from "ar-graph-view/react";
import "ar-graph-view/graphview.css";

function Chart({ initialData }) {
  const [data] = useState(initialData);
  const view = useRef(null);   // the GraphView, for addNode, setLayout, toSVG, ...
  return (
    <Graph
      ref={view}
      data={data}
      controls
      style={{ height: 500 }}
      onNodeMoved={(e) => save(e)}
      onNodeClick={(nodeId, event) => console.log(nodeId)}
    />
  );
}
```

Every event is a prop (`onNodeMoved`, `onNodeUpdated`, `onEdgeAdded`, `onSaveFailed`, `onNodeClick`, ...), and the `ref` is the `GraphView` for everything else. React is only needed for this import.

## Use it from a script tag

The UMD build sets a global `graph` object with a default instance:

```html
<script src="https://cdn.jsdelivr.net/npm/ar-graph-view@0/dist/graphview.js"></script>
<link href="https://cdn.jsdelivr.net/npm/ar-graph-view@0/dist/graphview.css" rel="stylesheet">

<div id="graph_here" style="width: 1000px; height: 500px;"></div>
<script>
    graph.init("graph_here", { controls: true });   // controls: the built-in editing menu and zoom buttons
    graph.parse(data);   // same data as above
</script>
```

Either example renders this:

![A small hierarchy: a root, two children and three leaves, with a curved "depends on" link from a leaf to the other child](https://github.com/Magodra/ar-graph-view/raw/refs/tags/v0.3.0/docs/images/basic.svg)

Switch the layout at any time, for the whole graph or below one node:

```js
graph.setLayout("org");                                      // organization chart
graph.setLayout("network");                                  // force-directed
graph.setLayout({ type: "hierarchy", direction: "right" });
graph.setLayout("list", 3);                                  // Child B's subtree as an indented list
```

## Save changes

The component doesn't store data itself. Every change, by the user or from code, fires an event with the data that changed; save it, or call `serialize()` for the whole graph:

```js
graph.on("node_moved", ({ node_id, offset, position }) => save(node_id, { offset, position }));
graph.on("node_updated", ({ node_id, node }) => save(node_id, node));
graph.on("node_added", ({ node, parent, index }) => create(node, parent, index));
graph.on("edge_added", ({ edge }) => createEdge(edge));
```

Or point it at a backend that implements the [REST API](https://github.com/Magodra/ar-graph-view/blob/v0.3.0/docs/api/openapi.yaml). Changes then show at once and are sent one at a time; a failed save is rolled back (`save_failed`), and a conflict reloads the server's copy:

```js
graph.init("graph_here", { api_url: "https://example.com/api" });
graph.load("my-view-id");
```

Backends written in JavaScript can apply the same edit rules as the view: the package exports them (`patchNode`, `addEdgeTo`, `removeNodeFrom`, ...).

## Package contents

| File | Use |
|------|-----|
| `dist/graphview.mjs` | ES module (`import`) |
| `dist/react.mjs` | Optional React component (`import { Graph } from "ar-graph-view/react"`) |
| `dist/graphview.js` | UMD build, global `graph` |
| `dist/graphview.css` | Styles, themable through `--grv-*` custom properties |
| `dist/types/` | TypeScript declarations |

No runtime dependencies. Works in current evergreen browsers (Chrome, Edge, Firefox, Safari).

## Links

- Documentation: <https://github.com/Magodra/ar-graph-view/tree/v0.3.0/>
- Source and issues: <https://github.com/Magodra/ar-graph-view>

## License

MIT
