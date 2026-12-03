/**
 * Pointer events: a press that moves past `DRAG_THRESHOLD` drags (a node, or
 * the background to pan); released earlier it is a click. Escape cancels.
 */
import type { Id, Point } from "./types";

export const DRAG_THRESHOLD = 4;

export interface NodeDrag {
  /** The pointer moved by (dx, dy) in client pixels since the press. */
  move(dx: number, dy: number, client: Point): void;
  drop(): void;
  cancel(): void;
}

export interface DragHost {
  nodeAt(target: EventTarget | null): Id | null;
  edgeAt(target: EventTarget | null): Id | null;
  /** A tree edge under the target, by its child node's id. */
  treeEdgeAt(target: EventTarget | null): Id | null;
  /** Presses on these never drag or select (controls, links, form fields, menus). */
  isControl(target: EventTarget | null): boolean;
  beginNodeDrag(id: Id, event: PointerEvent): NodeDrag | null;
  panBy(dx: number, dy: number): void;
  click(kind: ClickKind, id: Id | null, event: PointerEvent): void;
  draggingChanged(dragging: boolean, kind: "node" | "pan", id: Id | null, dropped: boolean): void;
}

export type ClickKind = "node" | "edge" | "tree_edge" | "background";

const CONTROL = "button, a[href], input, select, textarea, label, [contenteditable], .grv-control, .grv-popup";

export const isControlTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(CONTROL) !== null;

export class DragController {
  private press: { x: number; y: number; id: number; node: Id | null; edge: Id | null; tree: Id | null; event: PointerEvent } | null = null;
  private active: { kind: "node"; drag: NodeDrag | null; node: Id } | { kind: "pan"; lastX: number; lastY: number } | null = null;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    private readonly root: HTMLElement,
    stage: HTMLElement,
    private readonly host: DragHost,
  ) {
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      el.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener));
    };
    on(stage, "pointerdown", (e) => this.down(e));
    on(window, "pointermove", (e) => this.moveTo(e));
    on(window, "pointerup", (e) => this.up(e));
    on(window, "pointercancel", () => this.cancel());
    on(window, "keydown", (e) => {
      if (e.key === "Escape" && (this.active || this.press)) this.cancel();
    });
  }

  isDragging(): boolean {
    return this.active !== null;
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || this.host.isControl(e.target)) return;
    this.press = { x: e.clientX, y: e.clientY, id: e.pointerId, node: this.host.nodeAt(e.target), edge: this.host.edgeAt(e.target), tree: this.host.treeEdgeAt(e.target), event: e };
  }

  private moveTo(e: PointerEvent): void {
    const press = this.press;
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!this.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (press.node !== null) {
        const drag = this.host.beginNodeDrag(press.node, press.event);
        this.active = { kind: "node", drag, node: press.node };
        if (!drag) return;
        this.root.classList.add("grv--dragging");
        this.host.draggingChanged(true, "node", press.node, false);
      } else {
        this.active = { kind: "pan", lastX: press.x, lastY: press.y };
        this.root.classList.add("grv--panning");
        this.host.draggingChanged(true, "pan", null, false);
      }
    }
    e.preventDefault();
    const active = this.active;
    if (active.kind === "node") active.drag?.move(dx, dy, { x: e.clientX, y: e.clientY });
    else {
      this.host.panBy(e.clientX - active.lastX, e.clientY - active.lastY);
      active.lastX = e.clientX;
      active.lastY = e.clientY;
    }
  }

  private up(e: PointerEvent): void {
    const press = this.press;
    if (!press || e.pointerId !== press.id) return;
    const active = this.active;
    this.press = null;
    this.active = null;
    if (!active) {
      if (press.node !== null) this.host.click("node", press.node, e);
      else if (press.edge !== null) this.host.click("edge", press.edge, e);
      else if (press.tree !== null) this.host.click("tree_edge", press.tree, e);
      else this.host.click("background", null, e);
      return;
    }
    this.root.classList.remove("grv--dragging", "grv--panning");
    if (active.kind === "node") {
      if (!active.drag) return;
      active.drag.drop();
      this.host.draggingChanged(false, "node", active.node, true);
    } else {
      this.host.draggingChanged(false, "pan", null, true);
    }
  }

  cancel(): void {
    const active = this.active;
    this.press = null;
    this.active = null;
    if (!active) return;
    this.root.classList.remove("grv--dragging", "grv--panning");
    if (active.kind === "node") {
      if (!active.drag) return;
      active.drag.cancel();
      this.host.draggingChanged(false, "node", active.node, false);
    } else this.host.draggingChanged(false, "pan", null, false);
  }

  destroy(): void {
    this.cancel();
    for (const fn of this.cleanup) fn();
  }
}
