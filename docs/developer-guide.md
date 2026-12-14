# Developer guide

## Setup

```sh
npm install
npm run dev        # examples at /examples/index.html
npm test
npm run lint
npm run build      # dist/graphview.js, .mjs, .css, react.mjs, types
```

The tooling is copied from `ar-timeline-view`: Vite (library mode), Vitest with jsdom, TypeScript in strict mode, oxlint with type-aware rules.

## How it fits together

Every change runs the same pipeline:

```
data ──parse──▶ model ──measure──▶ sizes ──layout──▶ positions ──place──▶ DOM ──route──▶ edges
                 ▲                                                                   │
                 └──────── edits, drags, REST responses (through the model) ◀───────┘
```

| Step | Module | Notes |
|------|--------|-------|
| Parse | `model.ts` | Validation, snake_case → camelCase, the parent tree, the block tree. All edit rules are here. |
| Measure | `render.ts` | Builds each node's element (body from `template.ts`, labels, style from `styles.ts`) and measures it. Behind a `Measurer` interface; tests use fixed sizes. Sizes are cached by the element's HTML (body, labels, style properties, classes, width limit), so a render measures only nodes that changed; the public `render()` and fonts finishing loading clear the cache. |
| Layout | `layout/` | Pure functions: `(block, sizes, options) → positions`. `index.ts` nests blocks inside out. No DOM, so test them directly. |
| Place | `render.ts` | Writes `transform`s; adds offsets of user moves. |
| Route | `edges.ts` | Paths from the placed frames and `shapes.ts` boundaries; arrows as SVG markers. |

`view.ts` holds it together: the public methods, events, selection, the save queue, and the `ResizeObserver`. `viewport.ts` owns the pan/zoom transform; `drag.ts` turns pointer events into node moves, block moves or panning. `shapes.ts` is a registry: the built-in shapes are registered through the same `registerShape` hosts use. `layers.ts` decides per edge whether it's shown and whether it pulls, from its layer and the block that holds its ends. `menu.ts` is the built-in menu; it only calls public `GraphView` methods, so it could be written by a host.

### DOM structure

```
.grv                      the host's element
  .grv-title              heading (view.name)
  .grv-stage              clip area, receives pan/zoom input
    .grv-viewport         transform: translate(...) scale(...)
      svg.grv-edges       edges and arrow markers
      .grv-edge-labels    HTML edge labels
      .grv-nodes
        .grv-node         one per visible node, positioned by transform
          svg.grv-frame   the shape's fill (and shadow)
          .grv-body       template output, in the content box
          svg.grv-outline the shape's stroke, above the body so the body can't cover part of it
          .grv-label.grv-label--top-left ...
          .grv-toggle     collapse toggle
    .grv-minimap          the minimap (controls.minimap)
  .grv-menu               ☰ view menu button (controls)
  .grv-zoom               zoom buttons (controls)
  .grv-popup              an open menu or inline editor (controls)
  .grv-tooltip            the view's own tooltip (tooltip_content / tooltip_class), position: fixed
```

## Rules to keep

- **Deterministic layouts.** Same data, same picture. Iterate in data order; the only randomness is seeded.
- **User moves live in the data** (`offset`, `position`), and each layout type has its own field, so switching layouts doesn't lose them.
- **Layouts never see offsets.** Offsets are added after the layout, which keeps hierarchies stable when users move things.
- **Edit rules in the model only.** The UI, the REST client and the mock server use the same functions.
- **Templates are HTML.** `{{placeholders}}` escape; functions must escape themselves.
- **Zero runtime dependencies.**

## Testing

- `model.test.ts`: parsing, every `parse()` error, serialize round-trips, edit rules.
- `layout/*.test.ts`: positions for small trees in each direction and arrangement, nesting, network determinism (same seed → same result), fixed positions respected, no overlaps.
- `shapes.test.ts`: content boxes and boundary intersections per built-in shape, and the registry with a star registered as in [examples/custom-shapes.html](../examples/custom-shapes.html):
  - a 5-point star in a 100 × 100 frame has 10 corners, the first at `(50, 0)`;
  - `boundary` straight up from the center is `(0, -50)` (a tip), and 36° clockwise from up it is the inner corner 25 from the center;
  - its content box is centered and square, about 28.6 wide (`25 · cos 36° · √2`), with every corner inside the star;
  - `aspect: 1` turns a requested 160 × 100 frame into 160 × 160; auto size grows the star until a 60 × 20 body fits its content box;
  - style options: `{ shape: "star", points: 8 }` reaches `polygon` merged over the defaults; `points: "8"` is a `parse()` error; an unknown option is a `parse()` error;
  - unknown shape names: a `parse()` error from the data, a `rect` and one warning from `--grv-shape`;
  - registering a built-in name rejects with `conflict`; a per-view shape doesn't leak to another view; a throwing `polygon` draws a `rect`.
- `edges.test.ts`: straight, curved, orthogonal and tree routes, arrows.
- `layers.test.ts`: which edges show in a hierarchy and a network block, edges between blocks (decided by the nearest common block), hidden layers, `links` with hidden layers, the reserved `tree` name.
- `menu.test.ts`: items per node (no Collapse on a leaf, no Link with no layers), `node_menu` filtering and custom actions, add child / sibling with `new_node` (including `null` and a promise), rename commit and cancel, delete with children asking, the keyboard commands (and that they follow `node_menu`).
- `template.test.ts`: placeholders, escaping, sections.
- `view.test.ts`: rendering, events, editing, selection, drag rules (real pointer events, a text-length `Measurer` from `test-utils.ts`), collapse, layers, the save queue against a mock `fetch` (success, rollback with cancelled followers, 409).
- `react.test.ts`: the wrapper in jsdom.

## Examples and the dev server

Example pages load `../dist/graphview.js` with a plain `<script>` tag; in the dev server a plugin swaps it for `src/global.ts`. Keep pages in that shape: one bundle `<script>`, one stylesheet `<link>`, then inline scripts. List every page in `examples/index.html`.

### Example images

`npm run build` ends with `scripts/export-examples.mjs`, as in ar-timeline-view. It serves the repository, opens the example pages in headless Chrome (light mode) against the built bundle, and saves `graph.toSVG()` of each to `docs/images/<name>.svg`; the list is `EXPORTS` in the script. The docs show those images, so commit them whenever they change. It uses Puppeteer's own Chrome when it's downloaded (`npx puppeteer browsers install chrome`), else the installed Chrome.

## Adding a feature

1. Data format and rules in `types.ts` / `model.ts`, with tests.
2. Rendering or layout.
3. Events and API in `view.ts`; the React wrapper's `EVENT_PROPS` if there's a new event.
4. REST: `api.ts`, `docs/api/openapi.yaml`, the mock server.
5. CLAUDE.md, the user guide, an example, and a line under `## Unreleased` in CHANGELOG.md.
