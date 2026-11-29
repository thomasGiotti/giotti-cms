import type { CmsPageOptions, ResolvedCmsConfig } from "../config.ts";
import { DATA_ID, type DataDefinition, type DataRegistry } from "../data/define.ts";

/**
 * Write allowlist. Clients never send paths: they send a page id, and the path comes from the
 * host config. Every path is still checked here before any read or write.
 */

export const CONTENT_ROOT = "src/content/";
export const CONTENT_EXTENSIONS = [".json"];
export const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

export class PathError extends Error {
  name = "PathError";
}

const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function assertAllowedPath(path: string, config: ResolvedCmsConfig): string {
  const roots = [CONTENT_ROOT, `${config.imagesDir}/`];
  const segments = path.split("/");
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  const root = roots.find((r) => path.startsWith(r));

  const ok =
    typeof path === "string" &&
    path.length <= 200 &&
    !path.startsWith("/") &&
    !/[\\\0:]/.test(path) &&
    segments.every((s) => SAFE_SEGMENT.test(s) && s !== "." && s !== "..") &&
    !path.includes("..") &&
    root !== undefined &&
    (root === CONTENT_ROOT ? CONTENT_EXTENSIONS : IMAGE_EXTENSIONS).includes(ext);

  if (!ok) throw new PathError("Chemin non autorisé");
  return path;
}

export function getPage(config: ResolvedCmsConfig, pageId: unknown): CmsPageOptions & { id: string } {
  if (typeof pageId !== "string" || !PAGE_ID.test(pageId) || !Object.hasOwn(config.pages, pageId)) {
    throw new PathError("Page inconnue");
  }
  const page = config.pages[pageId];
  assertAllowedPath(page.file, config);
  return { ...page, id: pageId };
}

/** A data entry from the site's registry; the file comes from server-side code, never the client. */
export function getData(config: ResolvedCmsConfig, registry: DataRegistry, id: unknown): DataDefinition & { id: string } {
  if (typeof id !== "string" || !DATA_ID.test(id) || !Object.hasOwn(registry, id)) throw new PathError("Données inconnues");
  const entry = registry[id];
  assertAllowedPath(entry.file, config);
  return { ...entry, id };
}

/** Called once at integration setup so a bad host config fails the build, not a request. */
export function assertConfigPaths(config: ResolvedCmsConfig) {
  if (!/^src\/assets\/[A-Za-z0-9/_-]+$/.test(config.imagesDir) || config.imagesDir.includes("..")) {
    throw new PathError(`imagesDir doit être un dossier sous src/assets/ (reçu : ${config.imagesDir})`);
  }
  for (const id of Object.keys(config.pages)) getPage(config, id);
}
