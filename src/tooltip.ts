/** Space, in px, between the pointer and the tooltip. */
const POINTER_GAP = 14;

/**
 * Shows the view's own tooltips, as the timeline view does. Only elements with `data-tip` have
 * one, which render.ts sets when a tooltip template that needs it is in use (`tooltip_content` or
 * `tooltip_class`). `build` makes the tooltip element for an item, or null for none. It lives in
 * the view's root, so a re-render keeps it but `destroy` removes it, and it is `position: fixed`,
 * so the view's overflow doesn't clip it. Pressing an item hides its tooltip until the pointer goes
 * elsewhere, and none shows during a drag, over a control or while `busy()`. Returns a function
 * that detaches.
 */
export function attachTooltip(root: HTMLElement, build: (item: HTMLElement) => HTMLElement | null, busy: () => boolean): () => void {
  let tip: HTMLElement | null = null;
  let current: Element | undefined;
  let pressed: Element | undefined;

  const hide = () => {
    tip?.remove();
    tip = null;
    current = undefined;
  };

  const itemAt = (target: EventTarget | null): HTMLElement | SVGElement | undefined => {
    if (!(target instanceof Element)) return undefined;
    if (busy() || root.classList.contains("grv--dragging") || root.classList.contains("grv--panning") || target.closest(".grv-control")) return undefined;
    const item = target.closest<HTMLElement | SVGElement>("[data-tip]") ?? undefined;
    return item && root.contains(item) ? item : undefined;
  };

  const place = (e: PointerEvent, node: HTMLElement) => {
    const { width, height } = node.getBoundingClientRect();
    const fits = (at: number, size: number, room: number) => at + size <= room;
    const x = e.clientX + POINTER_GAP;
    const y = e.clientY + POINTER_GAP;
    node.style.left = `${Math.max(0, fits(x, width, window.innerWidth) ? x : e.clientX - POINTER_GAP - width)}px`;
    node.style.top = `${Math.max(0, fits(y, height, window.innerHeight) ? y : e.clientY - POINTER_GAP - height)}px`;
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const item = itemAt(e.target);
    if (item !== pressed) pressed = undefined;
    if (!item || item === pressed) {
      hide();
      return;
    }
    if (item !== current) {
      hide();
      tip = build(item as HTMLElement);
      current = item;
      if (tip) root.append(tip);
    }
    if (tip) place(e, tip);
  };

  const onDown = (e: PointerEvent) => {
    pressed = itemAt(e.target);
    hide();
  };

  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("pointerleave", hide);
  root.addEventListener("wheel", hide, { passive: true });
  return () => {
    hide();
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerdown", onDown);
    root.removeEventListener("pointerleave", hide);
    root.removeEventListener("wheel", hide);
  };
}
