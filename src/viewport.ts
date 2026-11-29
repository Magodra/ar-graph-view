/**
 * Pan and zoom: one transform on `.grv-viewport`. `x`/`y` are the graph point
 * at the stage's top-left corner.
 */
import type { Point, Rect } from "./types";

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

export class Viewport {
  state: ViewportState = { x: 0, y: 0, zoom: 1 };
  min = 0.1;
  max = 4;

  constructor(
    private readonly stage: HTMLElement,
    private readonly layer: HTMLElement,
    private readonly changed: (state: ViewportState) => void,
  ) {}

  apply(): void {
    const { x, y, zoom } = this.state;
    this.layer.style.transform = `translate(${-x * zoom}px, ${-y * zoom}px) scale(${zoom})`;
    this.stage.style.setProperty("--grv-zoom", String(zoom));
  }

  set(state: Partial<ViewportState>, notify = true): void {
    const zoom = clamp(state.zoom ?? this.state.zoom, this.min, this.max);
    this.state = { x: state.x ?? this.state.x, y: state.y ?? this.state.y, zoom };
    this.apply();
    if (notify) this.changed({ ...this.state });
  }

  /** The stage's size in CSS pixels. */
  size(): { width: number; height: number } {
    return { width: this.stage.clientWidth, height: this.stage.clientHeight };
  }

  /** Client coordinates to graph coordinates. */
  toGraph(clientX: number, clientY: number): Point {
    const r = this.stage.getBoundingClientRect();
    return { x: this.state.x + (clientX - r.left) / this.state.zoom, y: this.state.y + (clientY - r.top) / this.state.zoom };
  }

  /** Graph coordinates to client coordinates. */
  toClient(p: Point): Point {
    const r = this.stage.getBoundingClientRect();
    return { x: r.left + (p.x - this.state.x) * this.state.zoom, y: r.top + (p.y - this.state.y) * this.state.zoom };
  }

  /** Zooms keeping the graph point under `client` (default: the stage's center) in place. */
  zoomTo(zoom: number, client?: Point): void {
    const r = this.stage.getBoundingClientRect();
    const cx = client ? client.x : r.left + r.width / 2;
    const cy = client ? client.y : r.top + r.height / 2;
    const anchor = this.toGraph(cx, cy);
    const z = clamp(zoom, this.min, this.max);
    this.set({ zoom: z, x: anchor.x - (cx - r.left) / z, y: anchor.y - (cy - r.top) / z });
  }

  panBy(dx: number, dy: number): void {
    this.set({ x: this.state.x - dx / this.state.zoom, y: this.state.y - dy / this.state.zoom });
  }

  /** Fits a rectangle (graph coordinates) into the stage, zooming in no further than 1. */
  fit(bounds: Rect, padding = 24): void {
    const { width, height } = this.size();
    if (!width || !height || !bounds.width || !bounds.height) {
      this.set({ x: bounds.x - padding, y: bounds.y - padding, zoom: 1 });
      return;
    }
    const zoom = clamp(Math.min((width - 2 * padding) / bounds.width, (height - 2 * padding) / bounds.height, 1), this.min, this.max);
    this.set({ zoom, x: bounds.x + bounds.width / 2 - width / 2 / zoom, y: bounds.y + bounds.height / 2 - height / 2 / zoom });
  }

  /** Centers a graph point. */
  center(p: Point): void {
    const { width, height } = this.size();
    this.set({ x: p.x - width / 2 / this.state.zoom, y: p.y - height / 2 / this.state.zoom });
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
