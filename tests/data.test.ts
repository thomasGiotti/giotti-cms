import { describe, expect, it } from "vitest";
import { z } from "astro/zod";
import { boolean, group, image, list, number, slug, text } from "../src/blocks/fields.ts";
import { defineData, parseData, type DataRegistry } from "../src/data/define.ts";
import { describeBlock, emptyItem } from "../src/editor/schema-info.ts";
import { publishData, publishPage, readData } from "../src/server/content.ts";
import { getData, PathError } from "../src/server/paths.ts";
import { gitBlobSha } from "../src/server/store.ts";
import { config, MemoryStore, registry } from "./helpers.ts";

const FILE = "src/content/data/vins.json";

const vins = defineData({
  label: "Les vins",
  file: FILE,
  schema: z.strictObject({
    cuvees: list(
      z.strictObject({
        name: text({ label: "Nom", max: 60 }),
        slug: slug({ label: "Adresse" }),
        price: number({ label: "Prix", min: 0, max: 1000, unit: "€" }),
        available: boolean({ label: "Disponible" }),
        photo: image({ label: "Photo", optional: true }),
      }),
      { label: "Cuvées", max: 5, unique: "slug" },
    ),
    contact: group({ phone: text({ label: "Téléphone", max: 20, pattern: { regex: /^0\d{9}$/, message: "10 chiffres" } }) }, { label: "Contact" }),
  }),
});
const data: DataRegistry = { vins };

const doc = { cuvees: [{ name: "Carpe Diem", slug: "carpe-diem", price: 12.5, available: true }], contact: { phone: "0683327493" } };
const initial = `${JSON.stringify(doc, null, 2)}\n`;

function setup() {
  const store = new MemoryStore();
  store.files.set(FILE, initial);
  const opts = { store, config, data, imageExists: (src: string) => src === "src/assets/images/vignes.jpg", user: "giotti" };
  return { store, opts };
}
const draft = (content: unknown, overrides: Record<string, unknown> = {}) => ({ data: "vins", sha: gitBlobSha(initial), content, ...overrides });
const withCuvee = (patch: Record<string, unknown>) => ({ ...doc, cuvees: [{ ...doc.cuvees[0], ...patch }] });

describe("nouveaux champs", () => {
  it("nombre : bornes, entier, et refus du texte", () => {
    const price = number({ label: "Prix", min: 0, max: 100 });
    expect(price.parse(12.5)).toBe(12.5);
    expect(price.safeParse(-1).success).toBe(false);
    expect(price.safeParse("12").success).toBe(false);
    expect(price.safeParse(Number.NaN).success).toBe(false);
    expect(number({ label: "Quantité", min: 1, max: 10, integer: true }).safeParse(2.5).success).toBe(false);
  });

  it("case à cocher : faux par défaut, booléen uniquement", () => {
    const flag = boolean({ label: "Disponible" });
    expect(flag.parse(undefined)).toBe(false);
    expect(flag.safeParse("true").success).toBe(false);
  });

  it("adresse (slug) : minuscules, chiffres et tirets", () => {
    const s = slug({ label: "Adresse" });
    expect(s.parse("carpe-diem")).toBe("carpe-diem");
    for (const bad of ["Carpe-Diem", "carpe diem", "../x", "-x", "été"]) expect(s.safeParse(bad).success).toBe(false);
  });

  it("motif d'un texte et liste à valeurs uniques", () => {
    expect(vins.schema.safeParse({ ...doc, contact: { phone: "06 83" } }).success).toBe(false);
    const twice = { ...doc, cuvees: [doc.cuvees[0], { ...doc.cuvees[0], name: "Autre" }] };
    const result = vins.schema.safeParse(twice);
    // Pointed at the duplicate itself, so the editor can focus it.
    expect(result.error?.issues.map((i) => i.path)).toEqual([["cuvees", 1, "slug"]]);
    expect(number({ label: "Prix", min: 0, max: 9 }).safeParse("abc").error?.issues[0].message).toMatch(/Nombre attendu/);
  });

  it("le panneau lit nombre, case à cocher, groupe et aide", () => {
    const fields = Object.fromEntries(describeBlock(vins.schema));
    expect(fields.contact).toMatchObject({ kind: "group", label: "Contact", fields: [["phone", { kind: "text" }]] });
    const cuvees = fields.cuvees;
    if (cuvees.kind !== "list" || cuvees.item.kind !== "object") throw new Error("liste attendue");
    const item = Object.fromEntries(cuvees.item.fields);
    expect(item.price).toMatchObject({ kind: "number", min: 0, max: 1000, unit: "€" });
    expect(item.available).toMatchObject({ kind: "boolean" });
    expect(item.slug).toMatchObject({ kind: "text", hint: expect.stringContaining("Minuscules") });
    expect(emptyItem(cuvees.item)).toEqual({ name: "Nom", slug: "", price: 0, available: false });
  });
});

describe("définition des données", () => {
  it.each(["src/pages/index.astro", "src/content/../.env.json", "/etc/passwd.json", "src/content/x.js", "package.json"])(
    "refuse le fichier %s dès le chargement",
    (file) => {
      expect(() => defineData({ label: "x", file, schema: z.strictObject({}) })).toThrow(/Fichier de données invalide/);
    },
  );

  it("parseData arrête le build avec un message lisible", () => {
    expect(() => parseData(vins, withCuvee({ price: "cher" }))).toThrow(/vins\.json[\s\S]*cuvees\.0\.price/);
    expect(parseData(vins, doc).cuvees[0].name).toBe("Carpe Diem");
  });

  it.each(["../vins", "__proto__", "constructor", "inconnu", "VINS", 42])("getData refuse l'identifiant %s", (id) => {
    expect(() => getData(config, data, id)).toThrow(PathError);
  });
});

describe("publication des données", () => {
  it("revalide et commite le seul fichier, avec un message clair", async () => {
    const { store, opts } = setup();
    const result = await publishData(draft(withCuvee({ name: "  Carpe\u0000 Diem ", price: 13 })), opts);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([FILE]);
    expect(store.commits[0].message).toBe("cms: mise à jour « Les vins » (par giotti)");
    const written = JSON.parse(store.files.get(FILE) as string);
    expect(written.cuvees[0]).toMatchObject({ name: "Carpe Diem", price: 13 });
    expect(result.sha).toBe(gitBlobSha(store.files.get(FILE) as string));
  });

  it("ignore tout chemin envoyé par le client", async () => {
    const { opts } = setup();
    await expect(publishData({ ...draft(doc), file: "src/pages/index.astro" }, opts)).rejects.toMatchObject({ status: 400 });
  });

  it.each(["../vins", "__proto__", "inconnu"])("refuse les données %s", async (id) => {
    const { opts } = setup();
    await expect(publishData(draft(doc, { data: id }), opts)).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ["prix négatif", withCuvee({ price: -1 })],
    ["prix en texte", withCuvee({ price: "12" })],
    ["clé inconnue", withCuvee({ onClick: "alert(1)" })],
    ["adresse invalide", withCuvee({ slug: "../admin" })],
    ["image hors de src/assets", withCuvee({ photo: { src: "public/x.jpg", alt: "a" } })],
  ])("refuse : %s", async (_, content) => {
    const { store, opts } = setup();
    await expect(publishData(draft(content), opts)).rejects.toMatchObject({ status: 422 });
    expect(store.commits).toHaveLength(0);
  });

  it("refuse une image qui n'existe pas", async () => {
    const { opts } = setup();
    await expect(publishData(draft(withCuvee({ photo: { src: "src/assets/images/absente.jpg", alt: "a" } })), opts)).rejects.toMatchObject({ status: 422 });
  });

  it("refuse si le fichier a changé entre-temps", async () => {
    const { opts } = setup();
    await expect(publishData(draft(doc, { sha: "0".repeat(40) }), opts)).rejects.toMatchObject({ status: 409 });
  });

  it("un identifiant de données ne publie jamais une page, et inversement", async () => {
    const { opts } = setup();
    await expect(publishPage({ page: "vins", sha: gitBlobSha(initial), content: doc }, { ...opts, registry })).rejects.toMatchObject({ status: 404 });
    await expect(publishData(draft(doc, { data: "domaine" }), opts)).rejects.toMatchObject({ status: 404 });
  });

  it("readData lit le fichier désigné par l'identifiant", async () => {
    const { store } = setup();
    const result = await readData(store, config, data, "vins");
    expect(result.content).toEqual(doc);
    expect(result.entry.file).toBe(FILE);
  });
});
