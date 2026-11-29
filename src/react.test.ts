import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Graph } from "./react";
import { GraphView } from "./view";
import type { GraphData } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data: GraphData = { nodes: [{ id: 1, text: "Root" }, { id: 2, parent: 1, text: "Child" }] };

afterEach(() => {
  document.body.replaceChildren();
});

describe("Graph (React)", () => {
  it("creates a view, parses data, passes events and exposes the view as ref", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const ref = createRef<GraphView>();
    const onNodeAdded = vi.fn();
    await act(async () => {
      root.render(createElement(Graph, { ref, data, onNodeAdded, style: { height: 300 } }));
    });
    expect(ref.current).toBeInstanceOf(GraphView);
    expect(ref.current!.serialize().nodes).toHaveLength(2);
    await act(async () => {
      await ref.current!.addNode({ id: 3, text: "New" }, { parent: 1 });
    });
    expect(onNodeAdded).toHaveBeenCalledWith(expect.objectContaining({ node_id: 3 }));
    await act(async () => root.unmount());
    expect(host.firstElementChild?.children.length ?? 0).toBe(0);
  });

  it("reports invalid data to onError", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onError = vi.fn();
    await act(async () => {
      root.render(createElement(Graph, { data: { nodes: [{ id: 1, parent: 9 }] }, onError }));
    });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "invalid" }));
    await act(async () => root.unmount());
  });
});
