import config from "virtual:giotti-cms/config";
import blocks from "virtual:giotti-cms/blocks";
import registry from "virtual:giotti-cms/data";
import { pageSchema, type PageContent } from "../blocks/define.ts";
import { withPictures } from "../blocks/images.ts";
import { parseData } from "../data/define.ts";
import { alternateUrls, createHrefMapper, localeFile, localize, localizePage } from "../i18n.ts";
import { picturesFor } from "./images.ts";

/** Content files as the build sees them, by project path ("src/content/pages/accueil.json"). */
const files = Object.fromEntries(
  Object.entries(import.meta.glob<unknown>("/src/content/**/*.json", { eager: true, import: "default" })).map(([path, value]) => [path.slice(1), value]),
);

const { locales } = config;
const mapper = createHrefMapper(config.pages, locales);

function assertLocale(locale: string) {
  if (!locales.all.includes(locale)) throw new Error(`[giotti-cms] Langue inconnue : ${locale} (locales : ${locales.all.join(", ")})`);
}

/** Maps a default-language site link to `locale`: "/domaine" → "/en/estate". */
export function localizeHref(href: string, locale: string = locales.default) {
  return mapper(href, locale);
}

/** URLs of the same page in every language, from any of its URLs: for hreflang and the language switch. */
export function alternates(path: string): Record<string, string> {
  return Object.fromEntries(alternateUrls(path, config.pages, locales));
}

/** Translation file of `file` in `locale`, or undefined (nothing translated yet). */
function translation(file: string, locale: string) {
  if (locale === locales.default) return undefined;
  const path = localeFile(file, locale, locales);
  return Object.hasOwn(files, path) ? files[path] : undefined;
}

/** Raw content of a page, by its id in the CMS config, in `locale` (translation laid over the default). */
export function pageContent(page: string, locale: string = locales.default): unknown {
  assertLocale(locale);
  const entry = Object.hasOwn(config.pages, page) ? config.pages[page] : undefined;
  if (!entry) throw new Error(`[giotti-cms] Page inconnue : ${page}`);
  if (!Object.hasOwn(files, entry.file)) throw new Error(`[giotti-cms] Fichier introuvable : ${entry.file}`);
  const base = files[entry.file];
  if (locale === locales.default) return base;
  // The default content is validated first, so the translation is laid over a known shape.
  const parsed = pageSchema(blocks).safeParse(base);
  if (!parsed.success) return base;
  return localizePage(blocks, parsed.data as PageContent, translation(entry.file, locale), { mapHref: (href) => mapper(href, locale) });
}

/** One data file in `locale`, validated (an invalid translation fails the build), without image variants. */
export function dataIn<T = unknown>(id: string, locale: string = locales.default): T {
  assertLocale(locale);
  const definition = Object.hasOwn(registry, id) ? registry[id] : undefined;
  if (!definition) throw new Error(`[giotti-cms] Données inconnues : ${id}`);
  if (!Object.hasOwn(files, definition.file)) throw new Error(`[giotti-cms] Fichier de données introuvable : ${definition.file}`);
  const base = parseData(definition, files[definition.file]);
  if (locale === locales.default) return base as T;
  const localized = localize(definition.schema, base, translation(definition.file, locale), { mapHref: (href) => mapper(href, locale) });
  return parseData({ ...definition, file: localeFile(definition.file, locale, locales) }, localized) as T;
}

async function load(locale: string) {
  const out: Record<string, unknown> = {};
  for (const id of Object.keys(registry)) {
    const data = dataIn(id, locale);
    out[id] = withPictures(data, await picturesFor(data));
  }
  return out;
}

const cache = new Map<string, Promise<Record<string, unknown>>>();

/** Every data file of the site in `locale`, validated, with image variants: what public pages render. */
export function siteData(locale: string = locales.default): Promise<Record<string, unknown>> {
  assertLocale(locale);
  // Rebuilt on each call in dev, where files change; once per build and language otherwise.
  if (import.meta.env.DEV) return load(locale);
  let entry = cache.get(locale);
  if (!entry) cache.set(locale, (entry = load(locale)));
  return entry;
}

/** Context of the React trees of a page: its data, route and link mapping, in its language. */
export async function siteContext(route: { page?: string; path: string; params: Record<string, string> }, locale: string = locales.default) {
  return {
    data: await siteData(locale),
    route: { ...route, ...(locales.all.length > 1 ? { locale } : {}) },
    href: (href: string) => mapper(href, locale),
  };
}
