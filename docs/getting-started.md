# Getting started

## Add it to a page

This page builds a small hierarchy (the same as [examples/basic.html](../examples/basic.html)).

![A small hierarchy with an extra dependency edge](images/basic.svg)

Build the library (`npm install`, then `npm run build`) and copy `dist/graphview.js` and `dist/graphview.css` into your site. Then:

```html
<!DOCTYPE html>
<html>
<head>
    <script src="graphview.js"></script>
    <link href="graphview.css" rel="stylesheet">
</head>
<body>
    <div id="graph_here" style="width: 1000px; height: 500px;"></div>
    <script>
        graph.init("graph_here");
        graph.parse({
            view: { name: "Example", layout: "tree" },
            nodes: [
                { id: 1, text: "Root" },
                { id: 2, parent: 1, text: "Child A" },
                { id: 3, parent: 1, text: "Child B" },
                { id: 4, parent: 3, text: "Grandchild" }
            ],
            edges: [
                { id: "e1", from: 2, to: 4, text: "depends on" }
            ]
        });
    </script>
</body>
</html>
```

Nodes form a hierarchy through `parent`. `edges` adds links that aren't part of the hierarchy. Without a height on the container the view is 480 px high (`view.height`).

Drag the background to pan, Ctrl+wheel to zoom, and drag nodes to move them. Moving a node in a hierarchy carries its children along.

## Use it as a module

```js
import { GraphView } from "ar-graph-view";
import "ar-graph-view/graphview.css";

const view = new GraphView(document.getElementById("graph_here"));
view.parse(data);
```

## Use it from React

```jsx
import { Graph } from "ar-graph-view/react";
import "ar-graph-view/graphview.css";

<Graph data={data} style={{ height: 500 }} onNodeMoved={(e) => save(e)} />;
```

## Switch layout

```js
graph.setLayout("network");   // force-directed
graph.setLayout("org");       // organization chart
graph.setLayout({ type: "hierarchy", direction: "right" });
```

## Next

- [User guide](user-guide.md): layouts, shapes, styles, templates, labels, edges, events and saving.
- [Examples](../examples/index.html): WBS, organization chart, network, mixed layouts, shapes.
