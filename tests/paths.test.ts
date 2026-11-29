import { describe, expect, it } from "vitest";
import { assertAllowedPath, assertConfigPaths, getPage, PathError } from "../src/server/paths.ts";
import { config } from "./helpers.ts";

describe("allowlist des chemins", () => {
  it.each([
    "src/content/pages/domaine.json",
    "src/content/pages/sub/page.json",
    "src/assets/cms/photo-vigne.webp",
    "src/assets/cms/2026/photo.JPG",
  ])("accepte %s", (path) => {
    expect(assertAllowedPath(path, config)).toBe(path);
  });

  it.each([
    ["remontée ..", "src/content/../../etc/passwd.json"],
    ["remontée en fin", "src/content/pages/.."],
    ["segment ..json", "src/content/..json"],
    ["absolu", "/src/content/pages/domaine.json"],
    ["absolu système", "/etc/passwd"],
    ["antislash", "src\\content\\pages\\domaine.json"],
    ["lecteur Windows", "C:/src/content/x.json"],
    ["octet nul", "src/content/pages/x.json\0.png"],
    ["encodage URL", "src/content/%2e%2e/x.json"],
    ["hors allowlist", "src/pages/index.astro"],
    ["hors allowlist (préfixe trompeur)", "src/contentx/pages/x.json"],
    ["config du site", "astro.config.mjs"],
    ["extension interdite", "src/content/pages/evil.mdx"],
    ["image dans content", "src/content/pages/photo.png"],
    ["json dans images", "src/assets/cms/data.json"],
    ["svg", "src/assets/cms/logo.svg"],
    ["fichier caché", "src/content/.env.json"],
    ["segment vide", "src/content//x.json"],
  ])("refuse : %s", (_, path) => {
    expect(() => assertAllowedPath(path, config)).toThrow(PathError);
  });

  it.each(["../domaine", "__proto__", "constructor", "toString", "DOMAINE", "", "inconnue", 42, null])(
    "refuse l'identifiant de page %s",
    (id) => {
      expect(() => getPage(config, id)).toThrow(PathError);
    },
  );

  it("dérive le chemin de l'identifiant, jamais de la requête", () => {
    expect(getPage(config, "domaine").file).toBe("src/content/pages/domaine.json");
  });

  it("refuse une config hôte qui pointe hors de src/content", () => {
    const bad = { ...config, pages: { x: { label: "x", file: "src/pages/x.json", fields: {} } } };
    expect(() => assertConfigPaths(bad)).toThrow(PathError);
    expect(() => assertConfigPaths({ ...config, imagesDir: "public/uploads" })).toThrow(PathError);
    expect(() => assertConfigPaths({ ...config, imagesDir: "src/assets/../../x" })).toThrow(PathError);
  });
});
