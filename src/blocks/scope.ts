// Addressing content: pure helpers shared by the renderer, the editor and the server (no React).

/**
 * A content file: a page built from blocks, or a data file (contact details, wines…). In another
 * language than the default, the key ends with "@<locale>" ("page:accueil@en"): the editor holds
 * the whole page in that language, the server keeps only its texts (see src/i18n.ts).
 */
export type DocKey = `page:${string}` | `data:${string}`;

/** "page:accueil@en" → { kind: "page", id: "accueil", locale: "en" }; no locale for the default language. */
export function parseDoc(key: string): { kind: "page" | "data"; id: string; locale?: string } {
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon) === "page" ? "page" : "data";
  const rest = key.slice(colon + 1);
  const at = rest.lastIndexOf("@");
  return at > 0 ? { kind, id: rest.slice(0, at), locale: rest.slice(at + 1) } : { kind, id: rest };
}

/** docKey("page", "accueil", "en") → "page:accueil@en"; without locale, the default-language file. */
export function docKey(kind: "page" | "data", id: string, locale?: string): DocKey {
  return `${kind}:${id}${locale ? `@${locale}` : ""}` as DocKey;
}

/**
 * Where the fields of a component live: the data of a block ("blocks.#<id>.data") or a place in
 * a data file ("cuvees.2", "" for the whole file). Field paths of <Editable> are relative to it.
 */
export type Scope = { doc: DocKey; path: string };

/** The page being rendered. `page` is its id in the CMS config, `params` its dynamic segments. */
export type Route = {
  page?: string;
  path: string;
  params: Record<string, string>;
  /** Language of the page (option `locales`); the default language when absent. */
  locale?: string;
};

/** Reads "steps.0.title" style paths; "#<id>" picks the array item with that id (a block). */
export function getPath(data: unknown, path: string): unknown {
  if (!path) return data;
  let value = data;
  for (const key of path.split(".")) {
    if (key.startsWith("#") && Array.isArray(value)) {
      value = value.find((item) => (item as { id?: unknown })?.id === key.slice(1));
      continue;
    }
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
