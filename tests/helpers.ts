import type { AuthContext, CookieJar, CookieOptions } from "../src/auth/types.ts";
import type { ResolvedCmsConfig } from "../src/config.ts";
import type { CmsEnv } from "../src/server/env.ts";
import { gitBlobSha, type ContentStore, type FileChange } from "../src/server/store.ts";

export class MemoryCookies implements CookieJar {
  values = new Map<string, { value: string; options: CookieOptions }>();
  deleted = new Map<string, Omit<CookieOptions, "maxAge">>();
  get(name: string) {
    const entry = this.values.get(name);
    return entry ? { value: entry.value } : undefined;
  }
  set(name: string, value: string, options: CookieOptions) {
    this.values.set(name, { value, options });
  }
  delete(name: string, options: Omit<CookieOptions, "maxAge">) {
    this.values.delete(name);
    this.deleted.set(name, options);
  }
}

export function context(cookies = new MemoryCookies(), url = "http://localhost:4322/auth/login", ip = "1.2.3.4"): AuthContext & { cookies: MemoryCookies } {
  return { request: new Request(url), url: new URL(url), cookies, clientAddress: ip };
}

export const config: ResolvedCmsConfig = {
  imagesDir: "src/assets/cms",
  maxImageBytes: 4 * 1024 * 1024,
  // Structure checks have their own tests (structure.test.ts).
  structure: "editable",
  images: { widths: [480, 800], formats: ["avif", "webp"] },
  tools: [],
  locales: { all: ["fr"], default: "fr" },
  pages: {
    domaine: {
      label: "Le domaine",
      file: "src/content/pages/domaine.json",
    },
  },
};

export class MemoryStore implements ContentStore {
  files = new Map<string, string | Uint8Array>();
  commits: { changes: FileChange[]; message: string }[] = [];
  async read(path: string) {
    const content = this.files.get(path);
    if (content === undefined) return null;
    return { content: typeof content === "string" ? content : new TextDecoder().decode(content), sha: gitBlobSha(content) };
  }
  async readBytes(path: string) {
    const content = this.files.get(path);
    return content === undefined ? null : new Uint8Array(typeof content === "string" ? new TextEncoder().encode(content) : content);
  }
  async commit(changes: FileChange[], message: string) {
    for (const c of changes) {
      const current = await this.read(c.path);
      if ((current?.sha ?? null) !== c.expectedSha) {
        const { ConflictError } = await import("../src/server/store.ts");
        throw new ConflictError();
      }
    }
    for (const c of changes) this.files.set(c.path, c.content);
    this.commits.push({ changes, message });
    return { commit: "abc" };
  }
}

export const strongSecret = "Zq8v!rT2#kLp9xWm4@Nc7bHs1&Ye6uJd";

export function testEnv(overrides: Partial<CmsEnv> = {}): CmsEnv {
  return {
    adminUser: "giotti",
    adminPasswordHash: "",
    sessionSecret: strongSecret,
    github: null,
    devDefaults: false,
    deeplKey: null,
    ...overrides,
  };
}

import { defineBlock, type BlockRegistry } from "../src/blocks/define.ts";
import { gallerySchema, heroSchema, textImageSchema } from "../src/blocks/defaults/schemas.ts";

const none = () => null;
export const registry: BlockRegistry = {
  hero: defineBlock({ type: "hero", label: "En-tête", schema: heroSchema, defaults: () => ({ title: "T" }), component: none }),
  "text-image": defineBlock({ type: "text-image", label: "Texte", schema: textImageSchema, defaults: () => ({}), component: none }),
  gallery: defineBlock({ type: "gallery", label: "Galerie", schema: gallerySchema, defaults: () => ({ images: [] }), component: none }),
};
