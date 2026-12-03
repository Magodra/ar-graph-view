/**
 * `{{placeholder}}` string templates: `{{path}}` is the item's value at a dot
 * path, HTML-escaped; `{{#path}}...{{/path}}` shows its content only when the
 * value is truthy. Deliberately small, so templates can be stored with the
 * data and edited by users safely.
 */

/**
 * Escapes text for use in HTML that a template returns. Other values are turned into text first;
 * `null` and `undefined` (a missing attribute) give "", so a function template doesn't fail on a
 * node that lacks a field.
 */
export const escapeHtml = (text: string | number | boolean | null | undefined): string =>
  (text === null || text === undefined ? "" : String(text)).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Part = string | { path: string } | { section: string; parts: Part[] };

const TOKEN = /\{\{\s*([#/]?)\s*([\w$.-]+)\s*\}\}/g;
const cache = new Map<string, Part[]>();

/** Parses a template; throws on unbalanced sections. */
export function compileTemplate(template: string): Part[] {
  const cached = cache.get(template);
  if (cached) return cached;
  const root: Part[] = [];
  const stack: { name: string; parts: Part[] }[] = [];
  let parts = root;
  let last = 0;
  for (const match of template.matchAll(TOKEN)) {
    if (match.index > last) parts.push(template.slice(last, match.index));
    last = match.index + match[0].length;
    const [, kind, path] = match;
    if (kind === "#") {
      const section = { section: path, parts: [] as Part[] };
      parts.push(section);
      stack.push({ name: path, parts });
      parts = section.parts;
    } else if (kind === "/") {
      const open = stack.pop();
      if (!open || open.name !== path) throw new Error(`Template section {{/${path}}} doesn't match an open {{#${path}}}`);
      parts = open.parts;
    } else {
      parts.push({ path });
    }
  }
  if (stack.length) throw new Error(`Template section {{#${stack[stack.length - 1].name}}} isn't closed`);
  if (last < template.length) parts.push(template.slice(last));
  cache.set(template, root);
  return root;
}

/** The value at a dot path (`owner.name`), or undefined. */
export function valueAt(item: unknown, path: string): unknown {
  let value: unknown = item;
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

const text = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return typeof value === "string" ? value : "";
};

function renderParts(parts: Part[], item: unknown): string {
  let out = "";
  for (const part of parts) {
    if (typeof part === "string") out += part;
    else if ("path" in part) out += escapeHtml(text(valueAt(item, part.path)));
    else if (valueAt(item, part.section)) out += renderParts(part.parts, item);
  }
  return out;
}

/** Fills a template with an item's values. */
export const fillTemplate = (template: string, item: unknown): string => renderParts(compileTemplate(template), item);
