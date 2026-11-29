import { describe, expect, it, vi } from "vitest";
import type { DocKey } from "../src/blocks/scope.ts";
import type { PageContent } from "../src/blocks/define.ts";
import { blockScope, createEditorStore } from "../src/editor/store.ts";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const SHA = "a".repeat(40);
const limits = { imagesDir: "src/assets/cms", maxBytes: 3_000_000 };
const route = { page: "p", path: "/", params: {} };

const page: PageContent = {
  blocks: [
    { id: "aaaaaa", type: "hero", data: { title: "A" } },
    { id: "bbbbbb", type: "hero", data: { title: "B", eyebrow: "x" } },
    { id: "cccccc", type: "hero", data: { title: "C" } },
  ],
};
const wines = { cuvees: [{ name: "Carpe Diem", price: 12.5 }, { name: "Gabilou", price: 6.5 }] };

const P: DocKey = "page:p";
const W: DocKey = "data:vins";
const block = (id: string) => blockScope(P, id);
const wine = (i: number) => ({ doc: W, path: `cuvees.${i}` });

function setup(storage = new MemoryStorage()) {
  vi.useFakeTimers();
  const store = createEditorStore(
    { docs: { [P]: { content: page, sha: SHA }, [W]: { content: wines, sha: SHA } }, pictures: {}, limits, route },
    storage as unknown as Storage,
  );
  return { store, storage };
}

const pageOf = (store: ReturnType<typeof setup>["store"]) => store.getState().content[P] as PageContent;
const titles = (store: ReturnType<typeof setup>["store"]) => pageOf(store).blocks.map((b) => b.data.title);
const winesOf = (store: ReturnType<typeof setup>["store"]) => store.getState().content[W] as typeof wines;

describe("brouillon du site", () => {
  it("modifie un champ d'un bloc ou d'un fichier de données sans toucher à la version publiée", () => {
    const { store } = setup();
    store.setField(block("bbbbbb"), "title", "Bé");
    store.setField(wine(1), "price", 7);
    expect(pageOf(store).blocks[1].data).toEqual({ title: "Bé", eyebrow: "x" });
    expect(winesOf(store).cuvees[1]).toEqual({ name: "Gabilou", price: 7 });
    expect(store.getState().base[P]).toBe(page);
    expect(store.getState().changed).toEqual([P, W]);
  });

  it("sauvegarde les seuls fichiers modifiés dans localStorage et les retrouve", () => {
    const { store, storage } = setup();
    store.setField(wine(0), "name", "Carpe Diem 2022");
    vi.runAllTimers();
    const saved = JSON.parse([...storage.data.values()][0]);
    expect(Object.keys(saved.content)).toEqual([W]);
    const again = setup(storage).store;
    const draft = again.savedDraft()!;
    expect(again.outdated(draft)).toEqual([]);
    again.restore(draft);
    expect(winesOf(again).cuvees[0].name).toBe("Carpe Diem 2022");
    expect(again.getState().changed).toEqual([W]);
  });

  it("signale un brouillon fait sur une version publiée depuis", () => {
    const { store, storage } = setup();
    store.setField(wine(0), "name", "X");
    vi.runAllTimers();
    const again = createEditorStore(
      { docs: { [P]: { content: page, sha: SHA }, [W]: { content: wines, sha: "b".repeat(40) } }, pictures: {}, limits, route },
      storage as unknown as Storage,
    );
    expect(again.outdated(again.savedDraft()!)).toEqual([W]);
  });

  it("efface le brouillon une fois revenu à l'état publié", () => {
    const { store, storage } = setup();
    store.setField(block("aaaaaa"), "title", "Z");
    vi.runAllTimers();
    store.discard();
    vi.runAllTimers();
    expect(store.getState().dirty).toBe(false);
    expect(storage.data.size).toBe(0);
  });

  it("prend les fichiers renvoyés par le serveur comme nouvelle base, sans toucher aux autres", () => {
    const { store, storage } = setup();
    store.setField(wine(0), "price", 13);
    store.setField(block("aaaaaa"), "title", "Z");
    vi.runAllTimers();
    const clean = { cuvees: [{ name: "Carpe Diem", price: 13 }, wines.cuvees[1]] };
    store.published({ [W]: { content: clean, sha: "c".repeat(40) } }, []);
    expect(store.getState().shas[W]).toBe("c".repeat(40));
    expect(store.getState().changed).toEqual([P]);
    expect(store.getState().history).toEqual({ undo: 0, redo: 0 });
    expect(storage.data.size).toBe(0);
  });

  it("ignore un bloc ou un fichier inconnu", () => {
    const { store } = setup();
    store.setField(block("inconnu"), "title", "x");
    store.setField({ doc: "data:autre", path: "" }, "x", 1);
    expect(store.getState().dirty).toBe(false);
  });

  it("change de page affichée et oublie la sélection", () => {
    const { store } = setup();
    store.select(wine(0));
    store.navigate({ page: "vin", path: "/vins/carpe-diem", params: { slug: "carpe-diem" } });
    expect(store.getState()).toMatchObject({ route: { path: "/vins/carpe-diem" }, selected: null });
  });

  it("oublie une sélection qui n'existe plus", () => {
    const { store } = setup();
    store.select(wine(1));
    store.setField({ doc: W, path: "" }, "cuvees", [wines.cuvees[0]]);
    expect(store.getState().selected).toBeNull();
  });
});

describe("blocs", () => {
  it("ajoute, déplace, duplique et supprime", () => {
    const { store } = setup();
    store.moveBlock(P, "aaaaaa", 2);
    expect(titles(store)).toEqual(["B", "C", "A"]);
    store.moveBlock(P, "aaaaaa", 0);
    expect(titles(store)).toEqual(["A", "B", "C"]);
    const copy = store.duplicateBlock(P, "bbbbbb")!;
    expect(titles(store)).toEqual(["A", "B", "B", "C"]);
    expect(copy).not.toBe("bbbbbb");
    expect(store.getState().selected).toEqual(block(copy));
    store.removeBlock(P, copy);
    const added = store.addBlock(P, "hero", { title: "Nouveau" }, 1);
    expect(titles(store)).toEqual(["A", "Nouveau", "B", "C"]);
    expect(pageOf(store).blocks[1].id).toMatch(/^[a-z0-9]{6,24}$/);
    store.removeBlock(P, added);
    expect(store.getState().selected).toBeNull();
    expect(store.getState().dirty).toBe(false);
  });

  it("garde l'adresse d'un bloc quand il est déplacé", () => {
    const { store } = setup();
    store.moveBlock(P, "cccccc", 0);
    store.setField(block("cccccc"), "title", "Cé");
    expect(titles(store)).toEqual(["Cé", "A", "B"]);
  });

  it("retire un champ facultatif", () => {
    const { store } = setup();
    store.setField(block("bbbbbb"), "eyebrow", undefined);
    expect(pageOf(store).blocks[1].data).toEqual({ title: "B" });
  });

  it("modifie les métadonnées de la page", () => {
    const { store } = setup();
    store.setMeta(P, "title", "Le domaine");
    expect(pageOf(store).meta).toEqual({ title: "Le domaine" });
    store.setMeta(P, "title", undefined);
    expect(pageOf(store)).not.toHaveProperty("meta");
  });
});

describe("annuler / rétablir", () => {
  it("annule et rétablit chaque opération, sur plusieurs fichiers", () => {
    const { store } = setup();
    store.moveBlock(P, "cccccc", 0);
    store.setField(wine(0), "price", 20);
    store.removeBlock(P, "aaaaaa");
    expect(titles(store)).toEqual(["C", "B"]);
    store.undo();
    expect(titles(store)).toEqual(["C", "A", "B"]);
    store.undo();
    expect(winesOf(store).cuvees[0].price).toBe(12.5);
    store.undo();
    expect(titles(store)).toEqual(["A", "B", "C"]);
    expect(store.getState().history).toEqual({ undo: 0, redo: 3 });
    store.redo();
    expect(titles(store)).toEqual(["C", "A", "B"]);
    store.moveBlock(P, "bbbbbb", 0);
    expect(store.getState().history.redo).toBe(0);
  });

  it("regroupe la frappe dans un même champ en une seule étape", () => {
    const { store } = setup();
    for (const value of ["S", "Se", "Sep", "Sept"]) {
      store.setField(block("aaaaaa"), "title", value);
      vi.advanceTimersByTime(200);
    }
    vi.advanceTimersByTime(1500);
    store.setField(block("aaaaaa"), "title", "Sept h");
    expect(store.getState().history.undo).toBe(2);
    store.undo();
    expect(titles(store)[0]).toBe("Sept");
    store.undo();
    expect(titles(store)[0]).toBe("A");
  });

  it("ne regroupe pas deux champs différents", () => {
    const { store } = setup();
    store.setField(wine(0), "name", "X");
    store.setField(wine(1), "name", "Y");
    expect(store.getState().history.undo).toBe(2);
  });
});

describe("images en attente", () => {
  it("n'envoie que les nouvelles images utilisées, une seule fois", () => {
    const { store } = setup();
    const blob = new Blob([new Uint8Array(10)], { type: "image/png" });
    store.setImage(block("aaaaaa"), "image", { src: "src/assets/cms/a-0123456789abcdef.png", blob });
    expect(pageOf(store).blocks[0].data.image).toEqual({ src: "src/assets/cms/a-0123456789abcdef.png", alt: "" });
    expect(store.getState().focus).toMatchObject({ scope: block("aaaaaa"), field: "image.alt", scroll: false });
    store.setImage(wine(1), "photo", { src: "src/assets/cms/b-0123456789abcdef.png", blob });
    store.setImage(block("bbbbbb"), "image", { src: "src/assets/cms/c-0123456789abcdef.png", blob });
    store.setField(block("bbbbbb"), "image", undefined);
    const pending = store.pendingUploads();
    expect(pending.map((u) => u.src).sort()).toEqual(["src/assets/cms/a-0123456789abcdef.png", "src/assets/cms/b-0123456789abcdef.png"]);
    expect(store.previewUrl(pending[0].src)).toMatch(/^blob:/);
    store.published({ [P]: { content: store.getState().content[P], sha: "b".repeat(40) }, [W]: { content: store.getState().content[W], sha: "b".repeat(40) } }, pending);
    expect(store.pendingUploads()).toEqual([]);
    expect(store.previewUrl("src/assets/cms/x-0123456789abcdef.png")).toBe("/api/cms/image?src=src%2Fassets%2Fcms%2Fx-0123456789abcdef.png");
  });
});
