/**
 * Build entry for the bundles (UMD global `graph`, and ESM): the library plus
 * its stylesheet, which Vite extracts to dist/graphview.css. The stylesheet is
 * imported here, not in index.ts, so the published type declarations have no
 * CSS import that apps would have to resolve.
 */
import "./styles.css";

export * from "./index";
