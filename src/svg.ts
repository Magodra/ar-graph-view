/**
 * SVG export, built from the rendered DOM: frames and edges as SVG paths with
 * their computed colors, bodies and labels as `<foreignObject>` HTML with the
 * main computed text styles inlined. Controls are left out.
 */
import type { GraphLayout } from "./layout/index";
import type { Renderer } from "./render";

const NS = "http://www.w3.org/2000/svg";
const XHTML = "http://www.w3.org/1999/xhtml";
const TEXT_STYLES = ["font-family", "font-size", "font-weight", "font-style", "color", "text-align", "line-height", "display", "flex-direction", "justify-content", "align-items", "gap", "white-space"];
const PAINT = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity"];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function inlineStyle(el: Element, props: string[]): string {
  const cs = getComputedStyle(el);
  return props.map((p) => `${p}:${cs.getPropertyValue(p)}`).filter((s) => !s.endsWith(":")).join(";");
}

function html(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".grv-control").forEach((c) => c.remove());
  // Inline the computed text styles of every element, so the export doesn't need the stylesheet.
  const source = [el, ...el.querySelectorAll("*")];
  const target = [clone, ...clone.querySelectorAll("*")];
  source.forEach((s, i) => {
    const t = target[i] as HTMLElement | undefined;
    if (t?.style) t.setAttribute("style", `${t.getAttribute("style") ?? ""};${inlineStyle(s, TEXT_STYLES)}`);
  });
  clone.setAttribute("xmlns", XHTML);
  return new XMLSerializer().serializeToString(clone);
}

export function toSVG(renderer: Renderer, layout: GraphLayout): string {
  const pad = 16;
  const b = layout.bounds;
  const x0 = b.x - pad;
  const y0 = b.y - pad;
  const w = b.width + 2 * pad;
  const h = b.height + 2 * pad;
  const parts: string[] = [];
  const bg = getComputedStyle(renderer.root).getPropertyValue("--grv-bg").trim() || "#ffffff";
  parts.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${esc(bg)}"/>`);

  for (const edge of renderer.edges) {
    for (const path of edge.el.querySelectorAll("path")) {
      if (path.classList.contains("grv-edge-hit")) continue;
      parts.push(`<path d="${esc(path.getAttribute("d") ?? "")}" style="${esc(inlineStyle(path, PAINT))}"/>`);
    }
    if (edge.label) {
      const r = edge.label.getBoundingClientRect();
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(edge.label.style.transform);
      if (m) {
        const lw = r.width / Number(getComputedStyle(renderer.stage).getPropertyValue("--grv-zoom") || 1) || 80;
        const lh = edge.label.offsetHeight || 18;
        parts.push(`<foreignObject x="${Number(m[1]) - lw / 2}" y="${Number(m[2]) - lh / 2}" width="${lw + 2}" height="${lh + 2}">${html(edge.label)}</foreignObject>`);
      }
    }
  }

  for (const [id, view] of renderer.nodes) {
    const c = layout.centers.get(id);
    if (!c) continue;
    const nx = c.x - view.width / 2;
    const ny = c.y - view.height / 2;
    parts.push(`<g transform="translate(${nx} ${ny})">`);
    parts.push(`<path d="${esc(view.path.getAttribute("d") ?? "")}" style="${esc(inlineStyle(view.path, PAINT))}"/>`);
    const body = view.body;
    parts.push(`<foreignObject x="${body.offsetLeft}" y="${body.offsetTop}" width="${body.offsetWidth}" height="${body.offsetHeight}">${html(body)}</foreignObject>`);
    // The stroke over the body, as on screen.
    parts.push(`<path d="${esc(view.outline.getAttribute("d") ?? "")}" style="${esc(inlineStyle(view.outline, PAINT))}"/>`);
    for (const label of view.el.querySelectorAll<HTMLElement>(".grv-label")) {
      parts.push(`<foreignObject x="${label.offsetLeft}" y="${label.offsetTop}" width="${label.offsetWidth + 2}" height="${label.offsetHeight + 2}">${html(label)}</foreignObject>`);
    }
    parts.push("</g>");
  }
  return `<svg xmlns="${NS}" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${x0} ${y0} ${w} ${h}">${parts.join("")}</svg>`;
}
