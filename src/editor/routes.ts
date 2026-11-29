import { getPath, type Route } from "../blocks/scope.ts";
import type { CmsPageOptions } from "../config.ts";
import type { LocaleConfig } from "../i18n.ts";
import type { SiteContent } from "./store.ts";

/**
 * Pages of the site the editor can show: static ones, and one per item for dynamic ones, in each
 * language. A route in another language than the default carries its `locale`.
 */

type Pages = Record<string, CmsPageOptions>;
const BASE = "http://site.invalid";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalize = (path: string) => path.replace(/\/$/, "") || "/";
const SINGLE: LocaleConfig = { all: ["fr"], default: "fr" };

/** URL of a page in a language: its `url` in the default language, else its entry in `urls`. */
function urlIn(page: CmsPageOptions, locale: string, locales: LocaleConfig) {
  return locale === locales.default ? page.url : page.urls?.[locale];
}

const localeOf = (locale: string, locales: LocaleConfig) => (locale === locales.default ? {} : { locale });

/** The page of an href of the site, or null (external link, anchor, unknown page). */
export function resolveRoute(href: string, pages: Pages, locales: LocaleConfig = SINGLE): Route | null {
  if (!href || href.startsWith("#")) return null;
  let url: URL;
  try {
    url = new URL(href, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  const path = normalize(url.pathname);
  for (const locale of locales.all) {
    for (const [id, page] of Object.entries(pages)) {
      const pattern = urlIn(page, locale, locales);
      if (!pattern) continue;
      const param = /\[(\w+)\]/.exec(pattern);
      if (!param) {
        if (normalize(pattern) === path) return { page: id, path, params: {}, ...localeOf(locale, locales) };
        continue;
      }
      const re = new RegExp(`^${escape(normalize(pattern)).replace(escape(param[0]), "([^/]+)")}$`);
      const match = re.exec(path);
      if (match) return { page: id, path, params: { [param[1]]: decodeURIComponent(match[1]) }, ...localeOf(locale, locales) };
    }
  }
  return null;
}

/** The same page in another language, or null when it has no URL there. */
export function routeIn(route: Route, locale: string, pages: Pages, locales: LocaleConfig): Route | null {
  const page = route.page ? pages[route.page] : undefined;
  const pattern = page && urlIn(page, locale, locales);
  if (!pattern) return null;
  const path = normalize(pattern.replace(/\[(\w+)\]/, (_, name: string) => encodeURIComponent(route.params[name] ?? "")));
  return { page: route.page, path, params: route.params, ...localeOf(locale, locales) };
}

export type RouteOption = { label: string; route: Route };

/** Every page in a language, for the page picker; dynamic pages are listed from the draft (a new wine shows up). */
export function listRoutes(pages: Pages, content: SiteContent, locale?: string, locales: LocaleConfig = SINGLE): RouteOption[] {
  const lang = locale ?? locales.default;
  const out: RouteOption[] = [];
  for (const [id, page] of Object.entries(pages)) {
    const pattern = urlIn(page, lang, locales);
    if (!pattern) continue;
    const param = /\[(\w+)\]/.exec(pattern);
    if (!param) {
      out.push({ label: page.label, route: { page: id, path: normalize(pattern), params: {}, ...localeOf(lang, locales) } });
      continue;
    }
    if (!page.entries) continue;
    const { data, list, key, label } = page.entries;
    const items = getPath(content[`data:${data}`], list);
    if (!Array.isArray(items)) continue;
    for (const item of items as Record<string, unknown>[]) {
      const value = String(item?.[key] ?? "");
      if (!value) continue;
      const path = normalize(pattern.replace(param[0], encodeURIComponent(value)));
      out.push({ label: `${page.label} · ${String(item?.[label] ?? value)}`, route: { page: id, path, params: { [param[1]]: value }, ...localeOf(lang, locales) } });
    }
  }
  return out;
}
