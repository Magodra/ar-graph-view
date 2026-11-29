/** Helpers for tests: jsdom has no layout, so sizes come from text length. */
import type { Measurer } from "./render";
import { GraphView, type GraphOptions } from "./view";

export const measurer: Measurer = {
  size: (el) => {
    const text = el.textContent ?? "";
    if (el.classList.contains("grv-body")) {
      const max = parseFloat(el.style.maxWidth) || 1000;
      return { width: Math.min(7 * text.length, max), height: 16 };
    }
    return { width: 6 * text.length, height: 12 };
  },
  cssVar: (el, name) => (el as HTMLElement).style?.getPropertyValue(name).trim() ?? "",
  ready: () => true,
};

export function makeView(options: GraphOptions = {}): GraphView {
  const el = document.createElement("div");
  el.style.height = "400px";
  document.body.append(el);
  return new GraphView(el, { measurer, ...options });
}

export function pointer(target: EventTarget, type: string, x: number, y: number, extra: PointerEventInit = {}): void {
  const Ctor = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
  target.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, ...extra }));
}

/** Clicks an element (press and release without moving). */
export function click(el: Element, extra: PointerEventInit = {}): void {
  pointer(el, "pointerdown", 10, 10, extra);
  pointer(window, "pointerup", 10, 10, extra);
}

/** Drags an element by (dx, dy). */
export function drag(el: Element, dx: number, dy: number): void {
  pointer(el, "pointerdown", 100, 100);
  pointer(window, "pointermove", 100 + dx / 2, 100 + dy / 2);
  pointer(window, "pointermove", 100 + dx, 100 + dy);
  pointer(window, "pointerup", 100 + dx, 100 + dy);
}

export const nodeEl = (view: GraphView, id: string | number) => view.root.querySelector(`.grv-node[data-id="${id}"]`)!;
