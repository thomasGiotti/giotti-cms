import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import { image, isSafeHref, link, normalizeRich, richtext, text } from "../src/blocks/fields.ts";

describe("liens", () => {
  it.each(["/vins", "/vins#cuvee", "#contact", "https://kalon-nodoz.fr", "http://exemple.fr/a?b=c", "mailto:kalonnodoz@orange.fr", "tel:+33683327493"])(
    "accepte %s",
    (href) => expect(isSafeHref(href)).toBe(true),
  );
  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox",
    "//evil.example",
    "/\\evil.example",
    "https://exemple.fr/\"onmouseover=alert(1)",
    "ftp://exemple.fr",
    "",
  ])("refuse %j", (href) => expect(isSafeHref(href)).toBe(false));
});

describe("champs", () => {
  it("nettoie le texte et applique les limites", () => {
    const schema = text({ label: "T", max: 10 });
    expect(schema.parse(" a​b ")).toBe("a b");
    expect(() => schema.parse("x".repeat(11))).toThrow();
    expect(() => schema.parse("   ")).toThrow();
    expect(text({ label: "T", optional: true }).parse(undefined)).toBeUndefined();
  });

  it("n'accepte que gras, italique et lien dans le texte riche", () => {
    const schema = richtext({ label: "R" });
    expect(schema.parse([{ text: " Bonjour " }, { text: "le", bold: true }, { text: " monde " }])).toEqual([
      { text: "Bonjour " },
      { text: "le", bold: true },
      { text: " monde" },
    ]);
    expect(() => schema.parse([{ text: "x", tag: "script" }])).toThrow();
    expect(() => schema.parse([{ text: "x", href: "javascript:alert(1)" }])).toThrow();
    expect(() => schema.parse("<b>x</b>")).toThrow();
  });

  it("fusionne les fragments identiques", () => {
    expect(normalizeRich([{ text: "a", italic: true }, { text: "b", italic: true }, { text: "" }])).toEqual([{ text: "ab", italic: true }]);
  });

  it("exige un texte alternatif et un chemin d'image sûr", () => {
    const schema = image({ label: "I" });
    expect(schema.parse({ src: "src/assets/images/a.jpg", alt: " Vignes " })).toEqual({ src: "src/assets/images/a.jpg", alt: "Vignes" });
    for (const src of ["src/assets/../x.jpg", "/src/assets/a.jpg", "src/assets/a.svg", "public/a.jpg", "src/assets/.hidden.jpg", "src/assets/a.jpg?x"]) {
      expect(() => schema.parse({ src, alt: "a" }), src).toThrow();
    }
    expect(() => schema.parse({ src: "src/assets/a.jpg", alt: "" })).toThrow();
  });

  it("valide les champs lien", () => {
    const schema = link({ label: "L" });
    expect(schema.parse({ label: "Vins", href: "/vins" })).toEqual({ label: "Vins", href: "/vins" });
    expect(() => schema.parse({ label: "x", href: "javascript:void(0)" })).toThrow();
    expect(() => z.strictObject({ cta: schema }).parse({ cta: { label: "x", href: "/a", target: "_blank" } })).toThrow();
  });
});
