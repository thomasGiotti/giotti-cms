import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import { boolean, image, link, list, number, select, slug, text } from "../src/blocks/fields.ts";
import { defineData, type DataRegistry } from "../src/data/define.ts";
import { publishData, publishPage } from "../src/server/content.ts";
import { gitBlobSha } from "../src/server/store.ts";
import { config as baseConfig, MemoryStore, registry } from "./helpers.ts";

const config = { ...baseConfig, structure: "locked" as const };
const IMG = "src/assets/images/vignes.jpg";

// Loose on purpose: the tests build invalid shapes too.
type Page = { blocks: { id: string; type: string; data: Record<string, any> }[] };

describe("pages : structure verrouillée", () => {
  const FILE = "src/content/pages/domaine.json";
  const page: Page = {
    blocks: [
      { id: "hero000001", type: "hero", data: { title: "Six hectares", image: { src: IMG, alt: "Vignes" } } },
      {
        id: "texte00001",
        type: "text-image",
        data: { title: "Histoire", body: [[{ text: "Il était une fois." }]], imagePosition: "left" },
      },
      { id: "galerie001", type: "gallery", data: { images: [{ image: { src: IMG, alt: "A" }, size: "normal" }], cta: { label: "Voir", href: "/vins" } } },
    ],
  };
  const initial = `${JSON.stringify(page, null, 2)}\n`;

  function publish(change: (draft: Page) => unknown) {
    const store = new MemoryStore();
    store.files.set(FILE, initial);
    const draft = change(structuredClone(page));
    const opts = { store, config, registry, imageExists: (src: string) => src === IMG || src === "src/assets/images/autre.jpg", user: "client" };
    return { store, result: publishPage({ page: "domaine", sha: gitBlobSha(initial), content: draft }, opts) };
  }

  it.each<[string, (d: Page) => unknown]>([
    ["un texte", (d) => ((d.blocks[0].data.title = "Sept hectares"), d)],
    ["un texte riche (gras, lien)", (d) => ((d.blocks[1].data.body = [[{ text: "Il était ", bold: true }, { text: "une fois", href: "/domaine" }]]), d)],
    ["une image et son texte alternatif", (d) => ((d.blocks[0].data.image = { src: "src/assets/images/autre.jpg", alt: "Autre" }), d)],
    ["le libellé d'un lien", (d) => ((d.blocks[2].data.cta = { label: "Découvrir", href: "/vins" }), d)],
    ["les photos d'une galerie (liste ouverte)", (d) => ((d.blocks[2].data.images = [{ image: { src: "src/assets/images/autre.jpg", alt: "B" }, size: "wide" }, ...d.blocks[2].data.images]), d)],
    ["le titre Google de la page", (d) => ({ ...d, meta: { title: "Le domaine" } })],
  ])("autorise : %s", async (_, change) => {
    const { store, result } = publish(change);
    await result;
    expect(store.commits).toHaveLength(1);
  });

  it.each<[string, (d: Page) => unknown, string]>([
    ["ajouter un bloc", (d) => ({ blocks: [...d.blocks, { id: "nouveau001", type: "hero", data: { title: "Nouveau" } }] }), "blocks"],
    ["supprimer un bloc", (d) => ({ blocks: d.blocks.slice(1) }), "blocks"],
    ["déplacer un bloc", (d) => ({ blocks: [d.blocks[1], d.blocks[0], d.blocks[2]] }), "blocks"],
    ["changer le type d'un bloc", (d) => ({ blocks: [{ ...d.blocks[0], type: "gallery", data: { images: [] } }, d.blocks[1], d.blocks[2]] }), "blocks"],
    ["ajouter un champ facultatif", (d) => ((d.blocks[0].data = { ...d.blocks[0].data, lede: "Chapeau" } as never), d), "blocks.0.data.lede"],
    ["retirer un champ facultatif", (d) => ((d.blocks[0].data = { title: "Six hectares" } as never), d), "blocks.0.data.image"],
    ["changer la position de l'image", (d) => ((d.blocks[1].data.imagePosition = "right"), d), "blocks.1.data.imagePosition"],
    ["changer l'adresse d'un lien", (d) => ((d.blocks[2].data.cta = { label: "Voir", href: "/commander" }), d), "blocks.2.data.cta.href"],
    ["ajouter un paragraphe (liste verrouillée)", (d) => ((d.blocks[1].data.body = [...d.blocks[1].data.body, [{ text: "Suite" }]]), d), "blocks.1.data.body"],
  ])("refuse : %s", async (_, change, path) => {
    const { store, result } = publish(change);
    await expect(result).rejects.toMatchObject({ status: 422, details: [expect.objectContaining({ path })] });
    expect(store.commits).toHaveLength(0);
  });

  it("une valeur par défaut absente du fichier n'est pas un changement", async () => {
    const store = new MemoryStore();
    const noDefault = { blocks: [{ id: "texte00001", type: "text-image", data: { title: "Histoire" } }] };
    const raw = `${JSON.stringify(noDefault)}\n`;
    store.files.set(FILE, raw);
    const opts = { store, config, registry, imageExists: () => true, user: "client" };
    const draft = { blocks: [{ id: "texte00001", type: "text-image", data: { title: "Histoire !", body: [], imagePosition: "left" } }] };
    await publishPage({ page: "domaine", sha: gitBlobSha(raw), content: draft }, opts);
    expect(store.commits).toHaveLength(1);
  });

  it("une version périmée est un conflit, pas une erreur de structure", async () => {
    const store = new MemoryStore();
    store.files.set(FILE, initial);
    const opts = { store, config, registry, imageExists: () => true, user: "client" };
    await expect(publishPage({ page: "domaine", sha: "0".repeat(40), content: { blocks: [] } }, opts)).rejects.toMatchObject({ status: 409 });
  });

  it("structure « editable » : le développeur garde la main", async () => {
    const store = new MemoryStore();
    store.files.set(FILE, initial);
    const opts = { store, config: baseConfig, registry, imageExists: () => true, user: "giotti" };
    await publishPage({ page: "domaine", sha: gitBlobSha(initial), content: { blocks: page.blocks.slice(1) } }, opts);
    expect(store.commits).toHaveLength(1);
  });
});

describe("données : structure verrouillée", () => {
  const FILE = "src/content/data/vins.json";
  const vins = defineData({
    label: "Les vins",
    file: FILE,
    schema: z.strictObject({
      phone: text({ label: "Téléphone", max: 20 }),
      address: slug({ label: "Adresse du domaine" }),
      hours: list(z.strictObject({ days: text({ label: "Jours", max: 40 }) }), { label: "Horaires", max: 7 }),
      cuvees: list(
        z.strictObject({
          slug: slug({ label: "Adresse" }),
          color: select({ label: "Couleur", options: ["Rouge", "Blanc"], fallback: "Rouge" }),
          price: number({ label: "Prix", min: 0, max: 100 }),
          available: boolean({ label: "Disponible" }),
          photo: image({ label: "Photo", optional: true }),
        }),
        { label: "Cuvées", max: 10, editable: true, unique: "slug" },
      ),
      cta: link({ label: "Lien" }),
    }),
  });
  const data: DataRegistry = { vins };
  const doc = {
    phone: "06 83 32 74 93",
    address: "tauriac",
    hours: [{ days: "Lundi" }],
    cuvees: [{ slug: "carpe-diem", color: "Rouge", price: 12.5, available: true }],
    cta: { label: "Commander", href: "/commander" },
  };
  const initial = `${JSON.stringify(doc, null, 2)}\n`;

  function publish(content: unknown) {
    const store = new MemoryStore();
    store.files.set(FILE, initial);
    const opts = { store, config, data, imageExists: () => true, user: "client" };
    return { store, result: publishData({ data: "vins", sha: gitBlobSha(initial), content }, opts) };
  }

  it("autorise les textes, prix, disponibilité, et tout dans une liste ouverte", async () => {
    const content = {
      ...doc,
      phone: "05 57 00 00 00",
      hours: [{ days: "Du lundi au samedi" }],
      cuvees: [
        { slug: "nouvelle", color: "Blanc", price: 9, available: false, photo: { src: IMG, alt: "Bouteille" } },
        { ...doc.cuvees[0], price: 13, available: false },
      ],
    };
    const { store, result } = publish(content);
    await result;
    expect(store.commits).toHaveLength(1);
  });

  it.each<[string, unknown, string]>([
    ["une ligne d'horaires en plus (liste fermée)", { ...doc, hours: [...doc.hours, { days: "Samedi" }] }, "hours"],
    ["changer une adresse publiée", { ...doc, address: "bourg" }, "address"],
    ["changer l'adresse d'un lien", { ...doc, cta: { label: "Commander", href: "/visites" } }, "cta.href"],
  ])("refuse : %s", async (_, content, path) => {
    const { store, result } = publish(content);
    await expect(result).rejects.toMatchObject({ status: 422, details: [expect.objectContaining({ path })] });
    expect(store.commits).toHaveLength(0);
  });
});
