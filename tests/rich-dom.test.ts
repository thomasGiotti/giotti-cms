// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { domToRich, richToHtml } from "../src/editor/rich-dom.ts";

const fromHtml = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return domToRich(el);
};

describe("texte riche ↔ DOM", () => {
  it("garde gras, italique et liens sûrs", () => {
    expect(fromHtml('Le <b>chai</b> et <em>la <a href="/vins">vigne</a></em>')).toEqual([
      { text: "Le " },
      { text: "chai", bold: true },
      { text: " et " },
      { text: "la ", italic: true },
      { text: "vigne", italic: true, href: "/vins" },
    ]);
  });

  it("supprime tout le reste (balises collées ou injectées)", () => {
    const nodes = fromHtml('<img src=x onerror="alert(1)">Avant<script>alert(1)</script><style>*{}</style><span onclick="x">après</span> <a href="javascript:alert(1)">lien</a>');
    expect(nodes).toEqual([{ text: "Avantaprès lien" }]);
    expect(richToHtml(nodes)).toBe("Avantaprès lien");
  });

  it("échappe le texte et les liens en sortie", () => {
    expect(richToHtml([{ text: "<img src=x onerror=alert(1)>" }])).toBe("&lt;img src=x onerror=alert(1)&gt;");
    expect(richToHtml([{ text: "x", href: 'javascript:alert(1)' }])).toBe("x");
    expect(richToHtml([{ text: "a", bold: true, italic: true, href: "/v" }])).toBe('<a href="/v"><em><strong>a</strong></em></a>');
  });

  it("fait l'aller-retour sans perte", () => {
    const nodes = [{ text: "Ils baptisent " }, { text: "Kalon", italic: true }, { text: ", le cœur." }];
    expect(fromHtml(richToHtml(nodes))).toEqual(nodes);
  });
});
