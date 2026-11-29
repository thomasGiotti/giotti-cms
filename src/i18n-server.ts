/**
 * Language helpers for the site's own pages: `import { dataIn, localizeHref, alternates } from "@giotti/cms/i18n"`.
 * Pure helpers (localize, translatable…) are exported too, for tools and tests.
 */
export { alternates, dataIn, localizeHref, pageContent, siteData } from "./server/site-data.ts";
export { createHrefMapper, localeFile, localize, localizePage, pageTranslatable, pageUrl, translatable } from "./i18n.ts";
export type { LocaleConfig, LocalizeOptions } from "./i18n.ts";
