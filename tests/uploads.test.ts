import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publishPage } from "../src/server/content.ts";
import { gitBlobSha } from "../src/server/store.ts";
import { checkUpload, sniffImage } from "../src/server/uploads.ts";
import { parseUploadPath, slugify, uploadPath } from "../src/uploads.ts";
import { config, MemoryStore, registry } from "./helpers.ts";

const jpeg = new Uint8Array(readFileSync(new URL("../../../src/assets/images/about.jpg", import.meta.url)));

/** Smallest PNG header image-size can read: signature + IHDR (width, height). */
function png(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const nameFor = (bytes: Uint8Array, ext: "jpg" | "png" | "webp", slug = "photo") => uploadPath(config.imagesDir, slug, hash(bytes), ext);

describe("noms des images envoyées", () => {
  it.each([
    ["Photo d'été (1).JPG", "photo-d-ete-1"],
    ["../../etc/passwd.png", "etc-passwd"],
    ["....png", "image"],
    ["IMG_2024-06-01 à 10.32.15.jpeg", "img-2024-06-01-a-10-32-15"],
    ["x".repeat(80) + ".png", "x".repeat(40)],
  ])("%s -> %s", (input, slug) => {
    expect(slugify(input)).toBe(slug);
    expect(parseUploadPath(config.imagesDir, uploadPath(config.imagesDir, slugify(input), "a".repeat(64), "png"))?.slug).toBe(slug);
  });

  it.each([
    "src/assets/cms/../photo-0123456789abcdef.jpg",
    "src/assets/images/photo-0123456789abcdef.jpg",
    "src/assets/cms/sub/photo-0123456789abcdef.jpg",
    "src/assets/cms/photo-0123456789abcdef.svg",
    "src/assets/cms/Photo-0123456789abcdef.jpg",
    "src/assets/cms/photo-0123456789abcdeg.jpg",
    "src/assets/cms/-photo-0123456789abcdef.jpg",
  ])("refuse le chemin %s", (path) => {
    expect(parseUploadPath(config.imagesDir, path)).toBeNull();
  });
});

describe("contrôle d'une image envoyée", () => {
  it("reconnaît le vrai format par les premiers octets", () => {
    expect(sniffImage(jpeg)).toBe("jpg");
    expect(sniffImage(png(10, 10))).toBe("png");
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });

  it("accepte une image dont le nom correspond à son contenu", async () => {
    const name = nameFor(jpeg, "jpg");
    await expect(checkUpload({ name, bytes: jpeg }, config)).resolves.toEqual({ path: name, bytes: jpeg });
  });

  it.each([
    ["un nom qui ne correspond pas au contenu", () => ({ name: nameFor(png(1, 1), "jpg"), bytes: jpeg }), 422],
    ["une extension qui ment", () => ({ name: nameFor(jpeg, "png"), bytes: jpeg }), 422],
    ["du HTML déguisé", () => {
      const bytes = new TextEncoder().encode("<html><script>alert(1)</script>");
      return { name: nameFor(bytes, "png"), bytes };
    }, 415],
    ["un en-tête PNG tronqué", () => {
      const bytes = png(10, 10).slice(0, 12);
      return { name: nameFor(bytes, "png"), bytes };
    }, 422],
    ["une image géante (bombe de décompression)", () => {
      const bytes = png(20_000, 20_000);
      return { name: nameFor(bytes, "png"), bytes };
    }, 422],
    ["un fichier vide", () => ({ name: nameFor(new Uint8Array(), "png"), bytes: new Uint8Array() }), 422],
    ["un fichier trop lourd", () => {
      const bytes = new Uint8Array(config.maxImageBytes + 1);
      bytes.set(png(10, 10));
      return { name: nameFor(bytes, "png"), bytes };
    }, 413],
    ["un chemin hors du dossier d'images", () => ({ name: `src/content/pages/${hash(jpeg).slice(0, 16)}.jpg`, bytes: jpeg }), 422],
  ])("refuse %s", async (_, make, status) => {
    await expect(checkUpload(make(), config)).rejects.toMatchObject({ status });
  });
});

describe("publication avec des images", () => {
  const FILE = "src/content/pages/domaine.json";
  const initial = `${JSON.stringify({ blocks: [] }, null, 2)}\n`;

  function setup() {
    const store = new MemoryStore();
    store.files.set(FILE, initial);
    const opts = { store, config, registry, imageExists: async () => false, user: "giotti" };
    return { store, opts };
  }
  const draftWith = (src: string) => ({
    page: "domaine",
    sha: gitBlobSha(initial),
    content: { blocks: [{ id: "hero000001", type: "hero", data: { title: "Six hectares", image: { src, alt: "Les vignes" } } }] },
  });

  it("commite la page et ses nouvelles images ensemble", async () => {
    const { store, opts } = setup();
    const name = nameFor(jpeg, "jpg", "vignes");
    const unused = png(4, 4);
    await publishPage(draftWith(name), opts, [{ name, bytes: jpeg }, { name: nameFor(unused, "png"), bytes: unused }]);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => [c.path, c.expectedSha])).toEqual([
      [FILE, gitBlobSha(initial)],
      [name, null],
    ]);
    expect(store.commits[0].message).toBe("cms: publication de la page « Le domaine » et 1 image (par giotti)");
    expect(store.files.get(name)).toEqual(jpeg);
  });

  it("ne renvoie pas une image déjà présente dans le dépôt", async () => {
    const { store, opts } = setup();
    const name = nameFor(jpeg, "jpg");
    store.files.set(name, jpeg);
    await publishPage(draftWith(name), opts, [{ name, bytes: jpeg }]);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([FILE]);
  });

  it("accepte une image publiée plus tôt mais pas encore déployée", async () => {
    const { store, opts } = setup();
    const name = nameFor(jpeg, "jpg");
    await publishPage(draftWith(name), { ...opts, imageExists: async (src: string) => src === name });
    expect(store.commits).toHaveLength(1);
  });

  it("refuse une image référencée mais ni envoyée ni existante", async () => {
    const { store, opts } = setup();
    await expect(publishPage(draftWith(nameFor(jpeg, "jpg")), opts)).rejects.toMatchObject({ status: 422, message: "Image introuvable" });
    expect(store.commits).toHaveLength(0);
  });

  it("ne commite rien si une des images est refusée", async () => {
    const { store, opts } = setup();
    const name = nameFor(jpeg, "jpg");
    await expect(publishPage(draftWith(name), opts, [{ name, bytes: jpeg }, { name: nameFor(jpeg, "png"), bytes: jpeg }])).rejects.toMatchObject({ status: 422 });
    expect(store.commits).toHaveLength(0);
  });

  it("limite le nombre d'images par publication", async () => {
    const { opts } = setup();
    const files = Array.from({ length: 11 }, () => ({ name: nameFor(jpeg, "jpg"), bytes: jpeg }));
    await expect(publishPage(draftWith(files[0].name), opts, files)).rejects.toMatchObject({ status: 413 });
  });
});
