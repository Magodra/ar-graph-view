/**
 * Dev-server entry: exposes the library as `window.graph`, as the UMD bundle
 * does, so the examples run unchanged against the source.
 */
import * as graph from "./lib";

declare global {
  interface Window {
    graph: typeof graph;
  }
}

window.graph = graph;
