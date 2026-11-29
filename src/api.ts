/** Client for the REST API in CLAUDE.md and docs/api/openapi.yaml. */
import type { EdgeData, EdgePatchData, GraphData, Id, NodeData, NodePatchData, ViewSettingsData } from "./types";

/** A non-2xx response. `body` is the parsed JSON body, if there was one. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`REST request failed with status ${status}`);
    this.name = "ApiError";
  }
}

export interface Versioned {
  version: number;
}

const seg = (id: Id) => encodeURIComponent(String(id));
const query = (params: Record<string, string | number | undefined>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
};

export class RestClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  getView(viewId: Id): Promise<GraphData> {
    return this.request(`/views/${seg(viewId)}`, { method: "GET" });
  }

  patchView(viewId: Id, patch: Record<string, unknown>, version?: number): Promise<Versioned & { view: ViewSettingsData }> {
    return this.json("PATCH", `/views/${seg(viewId)}`, patch, version);
  }

  addNode(viewId: Id, node: NodeData, index: number | undefined, version?: number): Promise<Versioned & { node: NodeData }> {
    return this.json("POST", `/views/${seg(viewId)}/nodes`, index === undefined ? { node } : { node, index }, version);
  }

  patchNode(viewId: Id, nodeId: Id, patch: NodePatchData, version?: number): Promise<Versioned & { node: NodeData }> {
    return this.json("PATCH", `/views/${seg(viewId)}/nodes/${seg(nodeId)}`, patch, version);
  }

  patchNodes(viewId: Id, nodes: (NodePatchData & { id: Id })[], version?: number): Promise<Versioned & { nodes: NodeData[] }> {
    return this.json("PATCH", `/views/${seg(viewId)}/nodes`, { nodes }, version);
  }

  removeNode(viewId: Id, nodeId: Id, children: "remove" | "lift", version?: number): Promise<Versioned & { removed: Id[]; edges: Id[]; nodes: NodeData[] }> {
    return this.request(`/views/${seg(viewId)}/nodes/${seg(nodeId)}${query({ version, children })}`, { method: "DELETE" });
  }

  addEdge(viewId: Id, edge: EdgeData, version?: number): Promise<Versioned & { edge: EdgeData }> {
    return this.json("POST", `/views/${seg(viewId)}/edges`, { edge }, version);
  }

  patchEdge(viewId: Id, edgeId: Id, patch: EdgePatchData, version?: number): Promise<Versioned & { edge: EdgeData }> {
    return this.json("PATCH", `/views/${seg(viewId)}/edges/${seg(edgeId)}`, patch, version);
  }

  removeEdge(viewId: Id, edgeId: Id, version?: number): Promise<Versioned> {
    return this.request(`/views/${seg(viewId)}/edges/${seg(edgeId)}${query({ version })}`, { method: "DELETE" });
  }

  private json<T>(method: string, path: string, body: object, version: number | undefined): Promise<T> {
    return this.request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(version === undefined ? body : { ...body, version }),
    });
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    const res = await this.fetchImpl(this.baseUrl + path, { ...init, headers });
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = text;
    }
    if (!res.ok) throw new ApiError(res.status, body);
    return body as T;
  }
}
