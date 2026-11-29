import { describe, expect, it } from "vitest";
import { publishPage } from "../src/server/content.ts";
import { ConflictError, gitBlobSha, GitHubStore } from "../src/server/store.ts";
import { config, MemoryStore, registry } from "./helpers.ts";

const FILE = "src/content/pages/domaine.json";
const page = {
  blocks: [
    { id: "hero000001", type: "hero", data: { title: "Six hectares", image: { src: "src/assets/images/vignes.jpg", alt: "Vignes" } } },
    { id: "texte00001", type: "text-image", data: { title: "Histoire", body: [[{ text: "Il était une fois." }]] } },
  ],
};
const initial = `${JSON.stringify(page, null, 2)}\n`;

function setup() {
  const store = new MemoryStore();
  store.files.set(FILE, initial);
  const opts = { store, config, registry, imageExists: (src: string) => src === "src/assets/images/vignes.jpg", user: "giotti" };
  return { store, opts };
}

const draft = (content: unknown, overrides: Record<string, unknown> = {}) => ({ page: "domaine", sha: gitBlobSha(initial), content, ...overrides });
const withBlock = (data: Record<string, unknown>, type = "hero") => ({ blocks: [{ id: "hero000001", type, data }] });

describe("publication d'une page", () => {
  it("revalide, nettoie et commite le seul fichier de la page", async () => {
    const { store, opts } = setup();
    const content = withBlock({ title: "  Sept\u0000 hectares ", image: { src: "src/assets/images/vignes.jpg", alt: "Vignes" } });
    const result = await publishPage(draft(content), opts);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0].changes.map((c) => c.path)).toEqual([FILE]);
    expect(store.commits[0].message).toBe("cms: publication de la page « Le domaine » (par giotti)");
    const written = JSON.parse((store.files.get(FILE) as string));
    expect(written.blocks[0].data.title).toBe("Sept hectares");
    expect(result.sha).toBe(gitBlobSha((store.files.get(FILE) as string)));
    expect(result.content).toEqual(written);
  });

  it("ignore tout chemin envoyé par le client", async () => {
    const { opts } = setup();
    await expect(publishPage({ ...draft(page), path: "src/pages/index.astro" }, opts)).rejects.toMatchObject({ status: 400 });
  });

  it.each(["../domaine", "__proto__", "inconnue"])("refuse la page %s", async (id) => {
    const { opts } = setup();
    await expect(publishPage(draft(page, { page: id }), opts)).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ["type de bloc inconnu", { blocks: [{ id: "hero000001", type: "script", data: {} }] }],
    ["propriété en trop", withBlock({ title: "x", onClick: "alert(1)" })],
    ["champ obligatoire vide", withBlock({ title: "   " })],
    ["identifiant de bloc invalide", { blocks: [{ id: "../x", type: "hero", data: { title: "x" } }] }],
    ["identifiants en double", { blocks: [{ id: "abcdef1", type: "hero", data: { title: "a" } }, { id: "abcdef1", type: "hero", data: { title: "b" } }] }],
    ["texte trop long", withBlock({ title: "x".repeat(121) })],
    ["image hors de src/assets", withBlock({ title: "x", image: { src: "public/../.env.jpg", alt: "a" } })],
    ["image avec ..", withBlock({ title: "x", image: { src: "src/assets/../../secret.jpg", alt: "a" } })],
    ["image sans texte alternatif", withBlock({ title: "x", image: { src: "src/assets/images/vignes.jpg", alt: " " } })],
    ["lien javascript:", withBlock({ title: "x", cta: { label: "Go", href: "javascript:alert(1)" } }, "gallery")],
    ["lien javascript: dans un texte riche", withBlock({ body: [[{ text: "x", href: "javascript:alert(1)" }]] }, "text-image")],
    ["HTML dans un texte riche", withBlock({ body: [[{ text: "x", html: "<img onerror=alert(1)>" }]] }, "text-image")],
    ["contenu qui n'est pas une page", "<script>alert(1)</script>"],
  ])("refuse un contenu invalide : %s", async (_, content) => {
    const { store, opts } = setup();
    await expect(publishPage(draft(content), opts)).rejects.toMatchObject({ status: 422 });
    expect(store.commits).toHaveLength(0);
  });

  it("refuse une image qui n'existe pas", async () => {
    const { opts } = setup();
    const content = withBlock({ title: "x", image: { src: "src/assets/images/inconnue.jpg", alt: "a" } });
    await expect(publishPage(draft(content), opts)).rejects.toMatchObject({ status: 422, message: "Image introuvable" });
  });

  it("refuse si la page a été publiée entre-temps (conflit)", async () => {
    const { store, opts } = setup();
    await expect(publishPage(draft(page, { sha: "0".repeat(40) }), opts)).rejects.toBeInstanceOf(ConflictError);
    expect(store.commits).toHaveLength(0);
  });
});

describe("commit GitHub", () => {
  const target = { token: "github_pat_secret", repo: "giotti-studio/site", branch: "main" };

  function fakeGitHub(options: { remoteSha?: string; refStatus?: number } = {}) {
    const calls: { method: string; url: string; auth: string | null }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      calls.push({ method, url, auth: new Headers(init.headers).get("authorization") });
      const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
      if (url.includes("/git/ref/heads/main")) return ok({ object: { sha: "parent" } });
      if (url.includes("/contents/")) return ok({ type: "file", sha: options.remoteSha ?? "expected", content: "", encoding: "base64" });
      if (url.endsWith("/git/commits/parent")) return ok({ tree: { sha: "tree0" } });
      if (url.endsWith("/git/blobs")) return ok({ sha: "blob1" }, 201);
      if (url.endsWith("/git/trees")) return ok({ sha: "tree1" }, 201);
      if (url.endsWith("/git/commits")) return ok({ sha: "commit1" }, 201);
      if (url.includes("/git/refs/heads/main")) return ok({}, options.refStatus ?? 200);
      return ok({}, 404);
    }) as typeof fetch;
    return { calls, store: new GitHubStore(target, fetchImpl) };
  }

  const change = { path: FILE, content: "{}\n", expectedSha: "expected" };

  it("fait un seul commit atomique sur la branche configurée", async () => {
    const { calls, store } = fakeGitHub();
    expect(await store.commit([change], "msg")).toEqual({ commit: "commit1" });
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "GET", "POST", "POST", "POST", "PATCH"]);
    expect(calls.every((c) => c.url.startsWith("https://api.github.com/repos/giotti-studio/site/"))).toBe(true);
    expect(calls.every((c) => c.auth === "Bearer github_pat_secret")).toBe(true);
  });

  it("n'écrit rien si le fichier distant a changé", async () => {
    const { calls, store } = fakeGitHub({ remoteSha: "other" });
    await expect(store.commit([change], "msg")).rejects.toBeInstanceOf(ConflictError);
    expect(calls.some((c) => c.method !== "GET")).toBe(false);
  });

  it("signale un conflit si la branche a bougé pendant le commit", async () => {
    const { store } = fakeGitHub({ refStatus: 422 });
    await expect(store.commit([change], "msg")).rejects.toBeInstanceOf(ConflictError);
  });

  describe("un 404 de GitHub est expliqué", () => {
    // Fichier absent : 404 ; dépôt et branche répondent selon le cas testé.
    const store = (repo: number, branch: number) =>
      new GitHubStore(target, (async (url: string) => {
        const res = (status: number) => new Response("{}", { status });
        if (url.includes("/contents/")) return res(404);
        if (url.includes("/branches/")) return res(branch);
        return res(repo);
      }) as typeof fetch);

    it("dépôt inaccessible (nom faux ou jeton sans accès)", async () => {
      await expect(store(404, 200).read(FILE)).rejects.toThrow(/dépôt « giotti-studio\/site » inaccessible.*GITHUB_REPO/);
    });
    it("jeton refusé", async () => {
      await expect(store(401, 200).read(FILE)).rejects.toThrow(/GITHUB_TOKEN refusé/);
    });
    it("branche introuvable", async () => {
      await expect(store(200, 404).read(FILE)).rejects.toThrow(/branche « main » introuvable.*CMS_BRANCH/);
    });
    it("fichier simplement absent : null, sans erreur", async () => {
      expect(await store(200, 200).read(FILE)).toBeNull();
    });
  });

  it("ne met jamais le token dans un message d'erreur", async () => {
    const { store } = fakeGitHub({ refStatus: 500 });
    await expect(store.commit([change], "msg")).rejects.toThrow(/^(?!.*github_pat).*$/);
  });
});
