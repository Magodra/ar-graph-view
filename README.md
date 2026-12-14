# ar-graph-view

A graph view for web applications: hierarchies (work breakdown structures, organization charts, trees) and networks. Framework-free TypeScript with no runtime dependencies.

![A work breakdown structure: a project, four phases across, work packages in columns below them, with codes, owners, costs and dashed dependency links](docs/images/wbs.svg)

> **Status:** first version (0.1.0), not yet published to npm. Build with `npm install` and `npm run build`; see [CLAUDE.md](CLAUDE.md) for the design and what isn't built yet.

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

**Documentation:** [getting started](docs/getting-started.md) · [user guide](docs/user-guide.md) · [developer guide](docs/developer-guide.md) · [REST API](docs/api/openapi.yaml) · [examples](examples/index.html) · [changelog](CHANGELOG.md)

## License

MIT
