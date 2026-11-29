import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import { list, number, richtext, slug, text } from "../src/blocks/fields.ts";
import { defineData, type DataRegistry } from "../src/data/define.ts";
import { publishSite } from "../src/server/content.ts";
import { gitBlobSha } from "../src/server/store.ts";
import { deepl, richToXml, TranslateError, xmlToRich, type Translator } from "../src/server/translate.ts";
import { config as baseConfig, MemoryStore, registry } from "./helpers.ts";

const PAGE = "src/content/pages/domaine.json";
const EN_PAGE = "src/content/en/pages/domaine.json";
const WINES = "src/content/data/vins.json";
const EN_WINES = "src/content/en/data/vins.json";

const vins = defineData({
  label: "Cuvées",
  file: WINES,
  schema: z.strictObject({
    cuvees: list(
      z.strictObject({ name: text({ label: "Nom", max: 60, translate: false }), slug: slug({ label: "Adresse" }), tagline: text({ label: "Accroche" }), price: number({ label: "Prix", min: 0, max: 100 }) }),
      { label: "Cuvées", max: 10, editable: true, unique: "slug" },
    ),
    intro: richtext({ label: "Intro", optional: true }),
  }),
});
const data: DataRegistry = { vins };

const page = { blocks: [{ id: "hero000001", type: "hero", data: { title: "Six hectares" } }] };
const wines = { cuvees: [{ name: "Carpe Diem", slug: "carpe-diem", tagline: "Notre grand vin.", price: 12.5 }] };
const raw = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Fake translator: "EN(<texte>)", and the calls it received. */
function fake() {
  const calls: string[][] = [];
  const translate: Translator = async (texts) => (calls.push(texts), texts.map((t) => `EN(${t})`));
  return { calls, translate };
}

function setup(translate?: Translator) {
  const store = new MemoryStore();
  store.files.set(PAGE, raw(page));
  store.files.set(WINES, raw(wines));
  const config = { ...baseConfig, structure: "editable" as const, locales: { all: ["fr", "en"], default: "fr" } };
  return { store, opts: { store, config, registry, data, imageExists: () => true, user: "client", translate } };
}

const winesDoc = (content: unknown) => ({ doc: "data:vins", sha: gitBlobSha(raw(wines)), content });

describe("traduction automatique à la publication", () => {
  it("traduit seulement les textes français modifiés, et publie l'anglais dans le même commit", async () => {
    const { calls, translate } = fake();
    const { store, opts } = setup(translate);
    const result = await publishSite({ docs: [winesDoc({ cuvees: [{ ...wines.cuvees[0], tagline: "Notre plus grand vin.", price: 13 }] })] }, opts);
    expect(calls).toEqual([["Notre plus grand vin."]]);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([WINES, EN_WINES]);
    expect(JSON.parse(store.files.get(EN_WINES) as string)).toEqual({ cuvees: [{ slug: "carpe-diem", tagline: "EN(Notre plus grand vin.)" }] });
    expect(result.docs["data:vins@en"].content).toEqual({ cuvees: [{ name: "Carpe Diem", slug: "carpe-diem", tagline: "EN(Notre plus grand vin.)", price: 13 }] });
  });

  it("n'appelle pas le traducteur quand seuls des prix changent", async () => {
    const { calls, translate } = fake();
    const { store, opts } = setup(translate);
    await publishSite({ docs: [winesDoc({ cuvees: [{ ...wines.cuvees[0], price: 14 }] })] }, opts);
    expect(calls).toEqual([]);
    expect(store.files.has(EN_WINES)).toBe(false);
  });

  it("garde une traduction faite à la main dans la même publication", async () => {
    const { calls, translate } = fake();
    const { store, opts } = setup(translate);
    const french = { blocks: [{ ...page.blocks[0], data: { title: "Sept hectares" } }] };
    const english = { blocks: [{ ...page.blocks[0], data: { title: "Seven hectares in Tauriac" } }] };
    await publishSite({ docs: [{ doc: "page:domaine", sha: gitBlobSha(raw(page)), content: french }, { doc: "page:domaine@en", sha: "", content: english }] }, opts);
    expect(calls).toEqual([]);
    expect(JSON.parse(store.files.get(EN_PAGE) as string)).toEqual({ blocks: [{ id: "hero000001", data: { title: "Seven hectares in Tauriac" } }] });
  });

  it("traduit une nouvelle cuvée ajoutée en français", async () => {
    const { translate } = fake();
    const { store, opts } = setup(translate);
    const added = { name: "Mystrium", slug: "mystrium", tagline: "Un blanc sec.", price: 9 };
    await publishSite({ docs: [winesDoc({ cuvees: [...wines.cuvees, added] })] }, opts);
    expect(JSON.parse(store.files.get(EN_WINES) as string)).toEqual({ cuvees: [{ slug: "mystrium", tagline: "EN(Un blanc sec.)" }] });
  });

  it("publie le français même si la traduction échoue, avec un avertissement", async () => {
    const failing: Translator = async () => {
      throw new TranslateError("quota DeepL du mois atteint");
    };
    const { store, opts } = setup(failing);
    const result = await publishSite({ docs: [winesDoc({ cuvees: [{ ...wines.cuvees[0], tagline: "Nouveau." }] })] }, opts);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([WINES]);
    expect(result.warnings).toEqual(["Traduction automatique impossible (quota DeepL du mois atteint) : la version EN garde ses textes précédents."]);
  });

  it("garde le gras, l'italique et les liens d'un texte enrichi", async () => {
    const { calls, translate } = fake();
    const { store, opts } = setup(translate);
    const intro = [{ text: "Voir " }, { text: "nos vins", href: "/vins", bold: true }, { text: " & le domaine" }];
    await publishSite({ docs: [winesDoc({ ...wines, intro })] }, opts);
    expect(calls[0]).toEqual(['Voir <a n="0"><b>nos vins</b></a> &amp; le domaine']);
    expect(JSON.parse(store.files.get(EN_WINES) as string).intro).toEqual([
      { text: "EN(Voir " },
      { text: "nos vins", bold: true, href: "/vins" },
      { text: " & le domaine)" },
    ]);
  });
});

describe("texte enrichi ↔ XML", () => {
  it("fait l'aller-retour, adresses des liens gardées à part", () => {
    const nodes = [{ text: "A " }, { text: "b", bold: true, italic: true }, { text: "c", href: "https://example.com/?a=1&b=2" }];
    const { xml, hrefs } = richToXml(nodes);
    expect(xml).toBe('A <i><b>b</b></i><a n="0">c</a>');
    expect(hrefs).toEqual(["https://example.com/?a=1&b=2"]);
    expect(xmlToRich(xml, hrefs)).toEqual(nodes);
  });

  it("refuse des balises inventées ou mal fermées", () => {
    expect(xmlToRich("<b>texte", [])).toBeNull();
    expect(xmlToRich('<a n="3">x</a>', [])).toBeNull();
    expect(xmlToRich("a < b", [])).toBeNull();
  });
});

describe("client DeepL", () => {
  it("appelle l'API gratuite avec la clé, l'anglais britannique et le contexte", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ translations: [{ text: "Hello" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const translate = deepl({ key: "abc-key-1234567890abcdef:fx", source: "fr", context: "Domaine viticole", fetchImpl });
    expect(await translate(["Bonjour"], "en")).toEqual(["Hello"]);
    expect(requests[0].url).toBe("https://api-free.deepl.com/v2/translate");
    expect((requests[0].init.headers as Record<string, string>).authorization).toBe("DeepL-Auth-Key abc-key-1234567890abcdef:fx");
    expect(JSON.parse(requests[0].init.body as string)).toEqual({ text: ["Bonjour"], source_lang: "FR", target_lang: "EN-GB", tag_handling: "xml", context: "Domaine viticole" });
  });

  it("traduit en plusieurs requêtes au-delà de 50 textes, et signale le quota épuisé", async () => {
    let n = 0;
    const ok = (async (_: string, init: RequestInit) => {
      n++;
      const texts = JSON.parse(init.body as string).text as string[];
      return new Response(JSON.stringify({ translations: texts.map((t) => ({ text: t.toUpperCase() })) }));
    }) as unknown as typeof fetch;
    const out = await deepl({ key: "k".repeat(30), source: "fr", fetchImpl: ok })(Array.from({ length: 120 }, (_, i) => `t${i}`), "en");
    expect(n).toBe(3);
    expect(out[119]).toBe("T119");
    const quota = (async () => new Response("{}", { status: 456 })) as unknown as typeof fetch;
    await expect(deepl({ key: "k".repeat(30), source: "fr", fetchImpl: quota })(["x"], "en")).rejects.toThrow("quota DeepL du mois atteint");
  });
});
