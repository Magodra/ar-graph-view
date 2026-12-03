import { describe, expect, it } from "vitest";
import { compileTemplate, escapeHtml, fillTemplate, valueAt } from "./template";

describe("templates", () => {
  it("fills placeholders, escaped", () => {
    expect(fillTemplate("<b>{{text}}</b> {{cost}}", { text: "A & <B>", cost: 12 })).toBe("<b>A &#38; &#60;B&#62;</b> 12");
  });

  it("reads dot paths and leaves missing values empty", () => {
    expect(fillTemplate("{{owner.name}}|{{missing}}|{{owner.none}}", { owner: { name: "Ana" } })).toBe("Ana||");
    expect(valueAt({ a: { b: [1, 2] } }, "a.b.1")).toBe(2);
  });

  it("shows sections only for truthy values", () => {
    const t = "{{#owner}}by {{owner}}{{/owner}}{{#n}}n={{n}}{{/n}}";
    expect(fillTemplate(t, { owner: "Lee", n: 0 })).toBe("by Lee");
    expect(fillTemplate(t, { owner: "", n: 3 })).toBe("n=3");
  });

  it("nests sections", () => {
    expect(fillTemplate("{{#a}}[{{#b}}{{b}}{{/b}}]{{/a}}", { a: true, b: "x" })).toBe("[x]");
  });

  it("escapeHtml turns other values into text; null and undefined give an empty string", () => {
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(42)).toBe("42");
    expect(escapeHtml("<a>")).toBe("&#60;a&#62;");
  });

  it("rejects unbalanced sections", () => {
    expect(() => compileTemplate("{{#a}}x")).toThrow(/isn't closed/);
    expect(() => compileTemplate("{{/a}}")).toThrow(/doesn't match/);
    expect(() => compileTemplate("{{#a}}{{/b}}")).toThrow(/doesn't match/);
  });

  it("escapes quotes", () => {
    expect(escapeHtml(`"'`)).toBe("&#34;&#39;");
  });
});
