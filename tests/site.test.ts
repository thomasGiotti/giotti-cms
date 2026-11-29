import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import { list, number, slug, text } from "../src/blocks/fields.ts";
import { defineData, type DataRegistry } from "../src/data/define.ts";
import { listRoutes, resolveRoute } from "../src/editor/routes.ts";
import { publishSite } from "../src/server/content.ts";
import { gitBlobSha } from "../src/server/store.ts";
import { config as baseConfig, MemoryStore, registry } from "./helpers.ts";

const PAGE = "src/content/pages/domaine.json";
const WINES = "src/content/data/vins.json";

const vins = defineData({
  label: "Cuvées",
  file: WINES,
  schema: z.strictObject({
    cuvees: list(z.strictObject({ name: text({ label: "Nom", max: 60 }), slug: slug({ label: "Adresse" }), price: number({ label: "Prix", min: 0, max: 100 }) }), {
      label: "Cuvées",
      max: 10,
      editable: true,
      unique: "slug",
    }),
  }),
});
const data: DataRegistry = { vins };

const page = { blocks: [{ id: "hero000001", type: "hero", data: { title: "Six hectares" } }] };
const wines = { cuvees: [{ name: "Carpe Diem", slug: "carpe-diem", price: 12.5 }] };
const raw = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function setup(structure: "locked" | "editable" = "locked") {
  const store = new MemoryStore();
  store.files.set(PAGE, raw(page));
  store.files.set(WINES, raw(wines));
  const opts = { store, config: { ...baseConfig, structure }, registry, data, imageExists: () => true, user: "client" };
  return { store, opts };
}

const pageDoc = (content: unknown, sha = gitBlobSha(raw(page))) => ({ doc: "page:domaine", sha, content });
const winesDoc = (content: unknown, sha = gitBlobSha(raw(wines))) => ({ doc: "data:vins", sha, content });

describe("publication du site", () => {
  it("commite plusieurs fichiers en un seul commit et renvoie chacun nettoyé", async () => {
    const { store, opts } = setup();
    const result = await publishSite(
      {
        docs: [
          pageDoc({ blocks: [{ ...page.blocks[0], data: { title: "  Sept hectares " } }] }),
          winesDoc({ cuvees: [{ ...wines.cuvees[0], price: 13 }] }),
        ],
      },
      opts,
    );
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([PAGE, WINES]);
    expect(store.commits[0].message).toBe("cms: mise à jour de « Le domaine », « Cuvées » (par client)");
    expect(result.docs["page:domaine"].content).toEqual({ blocks: [{ ...page.blocks[0], data: { title: "Sept hectares" } }] });
    expect(result.docs["data:vins"].sha).toBe(gitBlobSha(store.files.get(WINES) as string));
  });

  it("ne commite rien si un seul des fichiers est refusé", async () => {
    const { store, opts } = setup();
    const docs = [pageDoc({ blocks: [{ ...page.blocks[0], data: { title: "Ok" } }] }), winesDoc({ cuvees: [{ ...wines.cuvees[0], price: -1 }] })];
    await expect(publishSite({ docs }, opts)).rejects.toMatchObject({ status: 422, details: [expect.objectContaining({ path: "Cuvées › cuvees.0.price" })] });
    expect(store.commits).toHaveLength(0);
  });

  it("refuse un changement de structure en nommant le fichier", async () => {
    const { opts } = setup();
    const docs = [pageDoc({ blocks: [] }), winesDoc(wines)];
    await expect(publishSite({ docs }, opts)).rejects.toMatchObject({ status: 422, details: [expect.objectContaining({ path: "Le domaine › blocks" })] });
  });

  it("refuse si un des fichiers a changé entre-temps", async () => {
    const { store, opts } = setup();
    await expect(publishSite({ docs: [pageDoc(page), winesDoc(wines, "0".repeat(40))] }, opts)).rejects.toMatchObject({ status: 409 });
    expect(store.commits).toHaveLength(0);
  });

  it.each([
    ["un fichier inconnu", { docs: [{ doc: "page:inconnue", sha: "a".repeat(40), content: {} }] }, 404],
    ["un type de fichier inconnu", { docs: [{ doc: "file:src/pages/index.astro", sha: "a".repeat(40), content: {} }] }, 404],
    ["un chemin à la place d'un identifiant", { docs: [{ doc: "data:../pages/domaine", sha: "a".repeat(40), content: {} }] }, 404],
    ["le même fichier deux fois", { docs: [pageDoc(page), pageDoc(page)] }, 400],
    ["aucun fichier", { docs: [] }, 400],
    ["une clé en trop", { docs: [{ ...pageDoc(page), path: PAGE }] }, 400],
  ])("refuse %s", async (_, input, status) => {
    const { store, opts } = setup();
    await expect(publishSite(input, opts)).rejects.toMatchObject({ status });
    expect(store.commits).toHaveLength(0);
  });
});

describe("pages de l'éditeur", () => {
  const pages = {
    accueil: { label: "Accueil", file: "src/content/pages/accueil.json", url: "/" },
    vins: { label: "Les vins", file: "src/content/pages/vins.json", url: "/vins" },
    vin: { label: "Fiche", file: "src/content/pages/vin.json", url: "/vins/[slug]", entries: { data: "vins", list: "cuvees", key: "slug", label: "name" } },
  };

  it("retrouve la page d'un lien du site", () => {
    expect(resolveRoute("/", pages)).toEqual({ page: "accueil", path: "/", params: {} });
    expect(resolveRoute("/vins/", pages)).toEqual({ page: "vins", path: "/vins", params: {} });
    expect(resolveRoute("/vins/carpe-diem", pages)).toEqual({ page: "vin", path: "/vins/carpe-diem", params: { slug: "carpe-diem" } });
    expect(resolveRoute("/vins/carpe-diem?x=1#y", pages)?.params).toEqual({ slug: "carpe-diem" });
  });

  it.each(["#intro", "https://exemple.fr/vins", "//exemple.fr/", "mailto:a@b.fr", "tel:+33600000000", "/inconnue", "/vins/a/b", ""])("ignore %s", (href) => {
    expect(resolveRoute(href, pages)).toBeNull();
  });

  it("liste une page par élément pour les pages dynamiques, d'après le brouillon", () => {
    const content = { "data:vins": { cuvees: [{ slug: "carpe-diem", name: "Carpe Diem" }, { slug: "nouvelle", name: "Nouvelle cuvée" }, { slug: "", name: "Sans adresse" }] } };
    expect(listRoutes(pages, content).map((r) => [r.label, r.route.path])).toEqual([
      ["Accueil", "/"],
      ["Les vins", "/vins"],
      ["Fiche · Carpe Diem", "/vins/carpe-diem"],
      ["Fiche · Nouvelle cuvée", "/vins/nouvelle"],
    ]);
  });
});

describe("publication d'une traduction", () => {
  const EN_PAGE = "src/content/en/pages/domaine.json";
  const EN_WINES = "src/content/en/data/vins.json";
  const bilingual = () => {
    const { store, opts } = setup();
    return { store, opts: { ...opts, config: { ...opts.config, locales: { all: ["fr", "en"], default: "fr" } } } };
  };

  it("n'écrit que les textes traduits, dans src/content/en, et renvoie la page complète", async () => {
    const { store, opts } = bilingual();
    const english = { blocks: [{ ...page.blocks[0], data: { title: "Six hectares in Tauriac" } }] };
    const result = await publishSite({ docs: [{ doc: "page:domaine@en", sha: "", content: english }] }, opts);
    expect(JSON.parse(store.files.get(EN_PAGE) as string)).toEqual({ blocks: [{ id: "hero000001", data: { title: "Six hectares in Tauriac" } }] });
    expect(store.files.get(PAGE)).toBe(raw(page));
    expect(result.docs["page:domaine@en"]).toEqual({ content: english, sha: gitBlobSha(store.files.get(EN_PAGE) as string) });
  });

  it("ignore les prix et la structure envoyés dans une traduction : ils viennent du français", async () => {
    const { store, opts } = bilingual();
    const english = { cuvees: [{ name: "Carpe Diem (EN)", slug: "carpe-diem", price: 1 }] };
    const result = await publishSite({ docs: [{ doc: "data:vins@en", sha: "", content: english }] }, opts);
    expect(JSON.parse(store.files.get(EN_WINES) as string)).toEqual({ cuvees: [{ slug: "carpe-diem", name: "Carpe Diem (EN)" }] });
    expect(result.docs["data:vins@en"].content).toEqual({ cuvees: [{ name: "Carpe Diem (EN)", slug: "carpe-diem", price: 12.5 }] });
  });

  it("laisse de côté un texte resté en français, et ne crée pas de fichier vide", async () => {
    const { store, opts } = bilingual();
    const result = await publishSite({ docs: [{ doc: "page:domaine@en", sha: "", content: page }] }, opts);
    expect(store.files.has(EN_PAGE)).toBe(false);
    expect(store.commits).toHaveLength(0);
    expect(result.docs["page:domaine@en"].sha).toBe("");
  });

  it("pose la traduction sur le français publié en même temps", async () => {
    const { store, opts } = bilingual();
    const french = { cuvees: [{ ...wines.cuvees[0], price: 14 }] };
    const english = { cuvees: [{ name: "Carpe Diem (EN)", slug: "carpe-diem", price: 12.5 }] };
    const result = await publishSite({ docs: [{ doc: "data:vins@en", sha: "", content: english }, winesDoc(french)] }, opts);
    expect(store.commits).toHaveLength(1);
    expect(result.docs["data:vins@en"].content).toEqual({ cuvees: [{ name: "Carpe Diem (EN)", slug: "carpe-diem", price: 14 }] });
  });

  it("refuse une langue inconnue et une traduction modifiée entre-temps", async () => {
    const { store, opts } = bilingual();
    await expect(publishSite({ docs: [{ doc: "page:domaine@de", sha: "", content: page }] }, opts)).rejects.toMatchObject({ status: 404 });
    store.files.set(EN_PAGE, raw({ blocks: [] }));
    await expect(publishSite({ docs: [{ doc: "page:domaine@en", sha: "", content: page }] }, opts)).rejects.toMatchObject({ status: 409 });
  });
});

describe("routes de l'éditeur dans une autre langue", () => {
  const pages = { domaine: { label: "Le domaine", file: PAGE, url: "/domaine", urls: { en: "/en/estate" } } };
  const locales = { all: ["fr", "en"], default: "fr" };

  it("reconnaît les adresses anglaises et les liste dans la langue affichée", () => {
    expect(resolveRoute("/en/estate", pages, locales)).toEqual({ page: "domaine", path: "/en/estate", params: {}, locale: "en" });
    expect(resolveRoute("/domaine", pages, locales)).toEqual({ page: "domaine", path: "/domaine", params: {} });
    expect(listRoutes(pages, {}, "en", locales).map((r) => r.route.path)).toEqual(["/en/estate"]);
  });
});
