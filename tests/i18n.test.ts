import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import * as fields from "../src/blocks/fields.ts";
import { defineBlock, type BlockRegistry } from "../src/blocks/define.ts";
import { alternateUrls, createHrefMapper, localeFile, localize, localizePage, pageTranslatable, translatable } from "../src/i18n.ts";

const locales = { all: ["fr", "en"], default: "fr" };
const pages = {
  accueil: { url: "/", urls: { en: "/en" } },
  domaine: { url: "/domaine", urls: { en: "/en/estate" } },
  vin: { url: "/vins/[slug]", urls: { en: "/en/wines/[slug]" } },
  seul: { url: "/seulement-fr" },
};

const wines = z.strictObject({
  phone: fields.text({ label: "Téléphone", translate: false }),
  intro: fields.richtext({ label: "Intro" }),
  cta: fields.link({ label: "Bouton" }),
  photo: fields.image({ label: "Photo" }),
  cuvees: fields.list(
    z.strictObject({ slug: fields.slug({ label: "Adresse" }), name: fields.text({ label: "Nom" }), price: fields.number({ label: "Prix", min: 0, max: 999 }) }),
    { label: "Cuvées", unique: "slug", editable: true },
  ),
  hours: fields.list(z.strictObject({ days: fields.text({ label: "Jours" }) }), { label: "Horaires" }),
});

const base = {
  phone: "06 83 32 74 93",
  intro: [{ text: "Voir " }, { text: "nos vins", href: "/vins/carpe-diem" }],
  cta: { label: "Commander", href: "/domaine#visite" },
  photo: { src: "src/assets/x.jpg", alt: "Les vignes" },
  cuvees: [
    { slug: "carpe-diem", name: "Carpe Diem", price: 12.5 },
    { slug: "java", name: "Java rosé", price: 9 },
  ],
  hours: [{ days: "Lundi" }, { days: "Samedi" }],
};

describe("adresses par langue", () => {
  const map = createHrefMapper(pages, locales);

  it("traduit les liens vers les pages du site, ancres et paramètres compris", () => {
    expect(map("/domaine", "en")).toBe("/en/estate");
    expect(map("/", "en")).toBe("/en");
    expect(map("/vins/carpe-diem", "en")).toBe("/en/wines/carpe-diem");
    expect(map("/domaine/#visite", "en")).toBe("/en/estate#visite");
  });

  it("laisse le reste tel quel", () => {
    expect(map("/domaine", "fr")).toBe("/domaine");
    expect(map("/plaquette/Kalon.pdf", "en")).toBe("/plaquette/Kalon.pdf");
    expect(map("https://example.com/domaine", "en")).toBe("https://example.com/domaine");
    expect(map("/seulement-fr", "en")).toBe("/seulement-fr");
  });

  it("retrouve la page dans toutes les langues depuis n'importe laquelle de ses adresses", () => {
    expect(Object.fromEntries(alternateUrls("/en/wines/java", pages, locales))).toEqual({ fr: "/vins/java", en: "/en/wines/java" });
    expect(Object.fromEntries(alternateUrls("/domaine", pages, locales))).toEqual({ fr: "/domaine", en: "/en/estate" });
  });

  it("range les traductions sous src/content/<langue>", () => {
    expect(localeFile("src/content/pages/accueil.json", "en", locales)).toBe("src/content/en/pages/accueil.json");
    expect(localeFile("src/content/pages/accueil.json", "fr", locales)).toBe("src/content/pages/accueil.json");
  });
});

describe("traduction posée sur le contenu français", () => {
  const map = createHrefMapper(pages, locales);
  const over = {
    phone: "+44 000",
    intro: [{ text: "See " }, { text: "our wines", href: "/vins/carpe-diem" }],
    cta: { label: "Order", href: "https://evil.example" },
    photo: { src: "src/assets/other.jpg", alt: "The vines" },
    // Items swapped on purpose: matched by slug, not by position.
    cuvees: [{ slug: "java", name: "Java rosé (EN)" }, { slug: "carpe-diem", name: "Carpe Diem (EN)", price: 1 }],
    hours: [{ days: "Monday" }],
  };
  const out = localize(wines, base, over, { mapHref: (h) => map(h, "en") }) as typeof base;

  it("prend les textes traduits et garde tout le reste du français", () => {
    expect(out.cta).toEqual({ label: "Order", href: "/en/estate#visite" });
    expect(out.photo).toEqual({ src: "src/assets/x.jpg", alt: "The vines" });
    expect(out.cuvees).toEqual([
      { slug: "carpe-diem", name: "Carpe Diem (EN)", price: 12.5 },
      { slug: "java", name: "Java rosé (EN)", price: 9 },
    ]);
  });

  it("ne traduit pas un champ marqué translate: false", () => {
    expect(out.phone).toBe("06 83 32 74 93");
  });

  it("traduit les liens du texte enrichi vers la langue", () => {
    expect(out.intro).toEqual([{ text: "See " }, { text: "our wines", href: "/en/wines/carpe-diem" }]);
  });

  it("garde le français là où la traduction manque", () => {
    expect(out.hours).toEqual([{ days: "Monday" }, { days: "Samedi" }]);
    expect(localize(wines, base, undefined)).toEqual(base);
  });

  it("extrait les textes à traduire, avec la clé de chaque élément", () => {
    expect(translatable(wines, base)).toEqual({
      intro: base.intro,
      cta: { label: "Commander" },
      photo: { alt: "Les vignes" },
      cuvees: [{ slug: "carpe-diem", name: "Carpe Diem" }, { slug: "java", name: "Java rosé" }],
      hours: [{ days: "Lundi" }, { days: "Samedi" }],
    });
  });

  it("une traduction extraite puis reposée redonne le contenu", () => {
    expect(localize(wines, base, translatable(wines, base))).toEqual(base);
  });
});

describe("pages", () => {
  const registry: BlockRegistry = {
    titre: defineBlock({
      type: "titre",
      label: "Titre",
      schema: z.strictObject({ title: fields.text({ label: "Titre" }), size: fields.select({ label: "Taille", options: ["s", "l"], fallback: "s" }) }),
      defaults: () => ({ title: "Titre", size: "s" as const }),
      component: () => null,
    }),
  };
  const page = { meta: { title: "Accueil" }, blocks: [{ id: "aaaaaa", type: "titre", data: { title: "Bonjour", size: "l" } }, { id: "bbbbbb", type: "titre", data: { title: "Au revoir", size: "s" } }] };

  it("associe les blocs par identifiant et garde leurs réglages", () => {
    const over = { meta: { title: "Home" }, blocks: [{ id: "bbbbbb", data: { title: "Goodbye", size: "l" } }] };
    expect(localizePage(registry, page, over)).toEqual({
      meta: { title: "Home" },
      blocks: [page.blocks[0], { id: "bbbbbb", type: "titre", data: { title: "Goodbye", size: "s" } }],
    });
  });

  it("extrait les textes d'une page", () => {
    expect(pageTranslatable(registry, page)).toEqual({
      meta: { title: "Accueil" },
      blocks: [{ id: "aaaaaa", data: { title: "Bonjour" } }, { id: "bbbbbb", data: { title: "Au revoir" } }],
    });
  });
});
