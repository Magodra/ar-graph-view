/**
 * The minimap (`controls: { minimap: true }`): the whole graph small, in a box in a corner of the
 * view, with the part on screen outlined. A press or drag in it centers the view there.
 */
import type { GraphLayout } from "./layout/index";
import type { EdgeView, NodeView } from "./render";
import { routePath } from "./edges";
import type { Id, Point, Rect } from "./types";

const SVG = "http://www.w3.org/2000/svg";

export interface MinimapHost {
  /** The stage the view is drawn in (the minimap goes in it). */
  stage: HTMLElement;
  /** The part of the graph on screen, in graph coordinates. */
  visible(): Rect;
  /** Centers the view on a graph point. */
  centerAt(p: Point): void;
}

export class Minimap {
  readonly el: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly content: SVGGElement;
  private readonly frame: SVGRectElement;
  /** The graph's bounds as last drawn. */
  private bounds: Rect | null = null;
  private stop: (() => void) | null = null;

  constructor(private readonly host: MinimapHost) {
    this.el = document.createElement("div");
    this.el.className = "grv-minimap grv-control";
    this.el.setAttribute("aria-hidden", "true");
    this.svg = document.createElementNS(SVG, "svg");
    this.svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    this.content = document.createElementNS(SVG, "g");
    this.frame = document.createElementNS(SVG, "rect");
    this.frame.setAttribute("class", "grv-minimap-view");
    this.svg.append(this.content, this.frame);
    this.el.append(this.svg);
    this.el.addEventListener("pointerdown", (e) => this.down(e));
    host.stage.append(this.el);
  }

  /** Draws the graph: node outlines in their fill, edges as thin lines. */
  draw(layout: GraphLayout, nodes: Map<Id, NodeView>, edges: EdgeView[]): void {
    this.content.replaceChildren();
    this.bounds = layout.bounds;
    for (const e of edges) {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("class", "grv-minimap-edge");
      path.setAttribute("d", routePath(e.path));
      this.content.append(path);
    }
    for (const [id, view] of nodes) {
      const c = layout.centers.get(id);
      if (!c) continue;
      // The node's own outline (a circle stays a circle), placed at its frame.
      const shape = document.createElementNS(SVG, "path");
      shape.setAttribute("class", "grv-minimap-node");
      shape.setAttribute("d", view.shape.path(view.width, view.height));
      shape.setAttribute("transform", `translate(${c.x - view.width / 2} ${c.y - view.height / 2})`);
      const fill = view.el.style.getPropertyValue("--grv-node-fill");
      if (fill) shape.style.fill = fill;
      this.content.append(shape);
    }
    this.update();
  }

  /** Moves the outline of the visible part (after a pan or zoom), and fits the map to the graph and it. */
  update(): void {
    const b = this.bounds;
    if (!b) return;
    const v = this.host.visible();
    // The map shows the graph and the visible part, so the outline never leaves it.
    const x = Math.min(b.x, v.x);
    const y = Math.min(b.y, v.y);
    const w = Math.max(b.x + b.width, v.x + v.width) - x;
    const h = Math.max(b.y + b.height, v.y + v.height) - y;
    const pad = Math.max(w, h) * 0.04;
    this.svg.setAttribute("viewBox", `${x - pad} ${y - pad} ${w + 2 * pad} ${h + 2 * pad}`);
    // Strokes stay about 1.5 px however large the graph is.
    const scale = Math.max((w + 2 * pad) / (this.el.clientWidth || 180), (h + 2 * pad) / (this.el.clientHeight || 120));
    this.svg.style.setProperty("--grv-minimap-scale", String(scale || 1));
    this.frame.setAttribute("x", String(v.x));
    this.frame.setAttribute("y", String(v.y));
    this.frame.setAttribute("width", String(Math.max(0, v.width)));
    this.frame.setAttribute("height", String(Math.max(0, v.height)));
  }

  /** The graph point under a client point. */
  private toGraph(clientX: number, clientY: number): Point | null {
    const m = this.svg.getScreenCTM?.();
    if (!m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.bounds) return;
    e.preventDefault();
    e.stopPropagation();
    const go = (ev: PointerEvent) => {
      const p = this.toGraph(ev.clientX, ev.clientY);
      if (p) this.host.centerAt(p);
    };
    go(e);
    const up = () => this.stop?.();
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    this.stop = () => {
      window.removeEventListener("pointermove", go);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this.stop = null;
    };
  }

  destroy(): void {
    this.stop?.();
    this.el.remove();
  }
}
