/** Options passed by the host site to `giottiCms({...})` in astro.config.mjs. */
export type CmsPageOptions = {
  label: string;
  /** JSON file holding the page content, relative to the project root, under src/content/. */
  file: string;
  /** Public URL of the page. A dynamic page has one segment in brackets: "/vins/[slug]". */
  url?: string;
  /** URL in each other language (option `locales`), e.g. { en: "/en/wines/[slug]" }. */
  urls?: Record<string, string>;
  /**
   * Dynamic page: one page per item of a data list, all sharing this file's blocks. The editor
   * lists them from the draft; the item's `key` value fills the URL segment.
   */
  entries?: { data: string; list: string; key: string; label: string };
};

export type CmsOptions = {
  pages: Record<string, CmsPageOptions>;
  /**
   * Languages of the site, the default first, e.g. ["fr", "en"]. Translations live under
   * src/content/<locale>/ and hold only texts (see src/i18n.ts). Default: one language, "fr".
   */
  locales?: string[];
  /**
   * With a DEEPL_API_KEY, texts changed in the default language are translated automatically at
   * publish time. This describes the site to the translator (not translated, not billed), e.g.
   * "Site d'un domaine viticole de Bordeaux : vins, cuvées, dégustation".
   */
  translationContext?: string;
  /** Folder for uploaded images, relative to the project root. Default: src/assets/cms */
  imagesDir?: string;
  /** Size limit of one image, in bytes, after the editor's resizing. Default 3 MB (a publish request is capped at 4 MB). */
  maxImageBytes?: number;
  /** Module exporting the block registry (default export), relative to the project root. */
  blocks?: string;
  /** Module exporting the site data registry (default export): forms for contact details, prices… */
  data?: string;
  /** Astro layout of the editor canvas: the site's <head> and global CSS, without header or footer. */
  layout?: string;
  /**
   * React component around the page content in the editor canvas, typically the site's header and
   * footer: ({ route, children }). Public pages render the same components with <Region>.
   */
  frame?: string;
  /** Extra CSS loaded only inside the editor canvas, e.g. to disable scroll animations. */
  editorStyles?: string;
  /**
   * "locked" (default): the client edits content only (texts, images, prices…) and the lists
   * marked `editable`; blocks, layout settings and link addresses stay as the developer built them.
   * "editable": the client may also add, move and remove blocks. Enforced by the server.
   */
  structure?: "locked" | "editable";
  /** Responsive image variants, same as the site's <Picture> usage. */
  images?: { widths?: number[]; formats?: ("avif" | "webp")[] };
  /**
   * Prerendered pages printed to PDF by Chrome at the end of the build, e.g. ["/plaquette"]: a
   * brochure kept in step with the site's prices. `true`: every built page carrying
   * <meta name="giotti:pdf">. Contract of such a page: see src/pdf.ts.
   */
  pdf?: string[] | true;
  /**
   * The site's own admin tools, listed on /admin: pages under /admin/ that load and publish site
   * data with @giotti/cms/tools (e.g. a brochure editor). href must start with /admin/.
   */
  tools?: { label: string; description?: string; href: string }[];
};

export type ResolvedCmsConfig = Required<Pick<CmsOptions, "imagesDir" | "maxImageBytes" | "structure" | "tools">> & {
  pages: Record<string, CmsPageOptions>;
  locales: { all: string[]; default: string };
  translationContext?: string;
  images: { widths: number[]; formats: ("avif" | "webp")[] };
};

export function resolveConfig(options: CmsOptions): ResolvedCmsConfig {
  const locales = options.locales?.length ? options.locales : ["fr"];
  for (const locale of locales) {
    if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale)) throw new Error(`[giotti-cms] Langue invalide : ${locale} (ex. "fr", "en")`);
  }
  for (const [id, page] of Object.entries(options.pages)) {
    for (const locale of Object.keys(page.urls ?? {})) {
      if (!locales.slice(1).includes(locale)) throw new Error(`[giotti-cms] Page « ${id} » : langue « ${locale} » absente de locales`);
    }
  }
  return {
    pages: options.pages,
    locales: { all: locales, default: locales[0] },
    ...(options.translationContext ? { translationContext: options.translationContext.slice(0, 2000) } : {}),
    imagesDir: (options.imagesDir ?? "src/assets/cms").replace(/\/+$/, ""),
    maxImageBytes: Math.min(options.maxImageBytes ?? 3 * 1024 * 1024, 4 * 1024 * 1024),
    structure: options.structure === "editable" ? "editable" : "locked",
    tools: (options.tools ?? []).map((tool) => {
      if (!tool.href.startsWith("/admin/")) throw new Error(`[giotti-cms] Outil « ${tool.label} » : l'adresse doit commencer par /admin/ (${tool.href})`);
      return tool;
    }),
    images: {
      widths: options.images?.widths ?? [480, 800, 1200, 1600, 2200],
      formats: options.images?.formats ?? ["avif", "webp"],
    },
  };
}
