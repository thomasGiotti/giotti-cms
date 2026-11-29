import type { FieldMeta, RichNode } from "./blocks/fields.ts";
import type { BlockRegistry, PageContent } from "./blocks/define.ts";

/**
 * Languages of the site. The default language owns the content: its files hold everything
 * (texts, prices, images, links, the order of blocks and items). Each other language has, under
 * src/content/<locale>/, a file with the same path holding only translated texts. At render time
 * the translation is laid over the default content, field by field, guided by the schema:
 * translatable fields (texts, rich texts, image alt texts, link labels) come from the translation
 * when present, everything else always comes from the default language. A price changed in French
 * therefore never leaves the English site behind, and a missing translation shows the French text.
 */

export type LocaleConfig = {
  /** Every language, the default first, e.g. ["fr", "en"]. */
  all: string[];
  default: string;
};

type PageUrls = { url?: string; urls?: Record<string, string> };

/** "src/content/pages/accueil.json" → "src/content/en/pages/accueil.json" for "en". */
export function localeFile(file: string, locale: string, locales: LocaleConfig) {
  if (locale === locales.default) return file;
  if (!file.startsWith("src/content/")) throw new Error(`[giotti-cms] Fichier hors de src/content : ${file}`);
  return `src/content/${locale}/${file.slice("src/content/".length)}`;
}

/** URL of a page in a language, or undefined when the page has none in that language. */
export function pageUrl(page: PageUrls, locale: string, locales: LocaleConfig): string | undefined {
  return locale === locales.default ? page.url : page.urls?.[locale];
}

const pattern = (url: string) =>
  new RegExp(`^${url.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\\\[([a-z0-9_-]+)\\\]|\[([a-z0-9_-]+)\]/gi, "([^/]+)")}$`);

/**
 * Maps a site link to another language: "/domaine" → "/en/estate", "/vins/carpe-diem" →
 * "/en/wines/carpe-diem", "/commander#formulaire" → "/en/order#formulaire". Links to anything else
 * (files, external sites, mailto:) are returned unchanged.
 */
export function createHrefMapper(pages: Record<string, PageUrls>, locales: LocaleConfig) {
  const routes = Object.values(pages).flatMap((page) =>
    page.url ? [{ from: page.url, re: pattern(page.url), to: Object.fromEntries(locales.all.map((l) => [l, pageUrl(page, l, locales)])) }] : [],
  );
  return (href: string, locale: string): string => {
    if (locale === locales.default || !href.startsWith("/") || href.startsWith("//")) return href;
    const cut = href.search(/[?#]/);
    const path = (cut === -1 ? href : href.slice(0, cut)).replace(/(.)\/$/, "$1");
    const rest = cut === -1 ? "" : href.slice(cut);
    for (const route of routes) {
      const match = route.re.exec(path);
      const target = route.to[locale];
      if (!match || !target) continue;
      const params = match.slice(1);
      let i = 0;
      return target.replace(/\[[a-z0-9_-]+\]/gi, () => params[i++] ?? "") + rest;
    }
    return href;
  };
}

/** The default-language URL of a page and its URL in every other language that has one. */
export function alternateUrls(path: string, pages: Record<string, PageUrls>, locales: LocaleConfig) {
  const toDefault = new Map<string, string>();
  const mapper = createHrefMapper(pages, locales);
  // Find the default-language path whose translation is `path` (or `path` itself).
  let base = path;
  for (const page of Object.values(pages)) {
    for (const locale of locales.all) {
      const url = pageUrl(page, locale, locales);
      const re = url && pattern(url);
      const match = re && re.exec(path);
      if (!match || !page.url) continue;
      let i = 0;
      base = page.url.replace(/\[[a-z0-9_-]+\]/gi, () => match.slice(1)[i++] ?? "");
    }
  }
  for (const locale of locales.all) toDefault.set(locale, mapper(base, locale));
  return toDefault;
}

// --- Laying a translation over the default content, guided by the schema --------------------------

type Schema = {
  _zod: { def: { type: string; innerType?: Schema; element?: Schema; in?: Schema; shape?: Record<string, Schema> } };
  meta?: () => (FieldMeta & { unique?: string }) | undefined;
  shape?: Record<string, Schema>;
};

function peel(schema: Schema) {
  let current = schema;
  let meta: (FieldMeta & { unique?: string }) | undefined;
  for (;;) {
    meta ??= current.meta?.();
    const { type, innerType } = current._zod.def;
    if ((type === "optional" || type === "default" || type === "nullable") && innerType) current = innerType;
    else return { inner: current, meta };
  }
}

const shapeOf = (schema: Schema) => schema.shape ?? schema._zod.def.shape;
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

export type LocalizeOptions = {
  /** Applied to every link address of the result (links and rich text), e.g. "/vins" → "/en/wines". */
  mapHref?: (href: string) => string;
};

/** Whether a field's value is translated (its text differs between languages). */
export function isTranslatable(meta: FieldMeta | undefined) {
  if (!meta) return false;
  if (meta.kind === "text") return !meta.permanent && meta.translate !== false;
  return meta.kind === "richtext" || meta.kind === "image" || meta.kind === "link";
}

/** Item of a translated list matching a default-language item: same id, same unique key, or same position. */
function matchItem(over: unknown, item: unknown, index: number, key: string | undefined) {
  if (!Array.isArray(over)) return undefined;
  if (isObject(item) && typeof item.id === "string") return over.find((o) => isObject(o) && o.id === item.id);
  if (key && isObject(item) && item[key] !== undefined) return over.find((o) => isObject(o) && o[key] === item[key]);
  return over[index];
}

function mapRich(nodes: RichNode[], mapHref: LocalizeOptions["mapHref"]) {
  return mapHref ? nodes.map((n) => (n.href ? { ...n, href: mapHref(n.href) } : n)) : nodes;
}

/** Default content with the translated texts of `over` laid on top (see the module comment). */
export function localize(schema: unknown, base: unknown, over: unknown, options: LocalizeOptions = {}): unknown {
  if (base === undefined || base === null) return base;
  const { inner, meta } = peel(schema as Schema);
  const { mapHref } = options;
  switch (meta?.kind) {
    case "text":
      return isTranslatable(meta) ? (nonEmpty(over) ?? base) : base;
    case "richtext": {
      const translated = Array.isArray(over) && over.some((n) => isObject(n) && nonEmpty(n.text)) ? (over as RichNode[]) : (base as RichNode[]);
      return mapRich(translated, mapHref);
    }
    case "image":
      return isObject(base) ? { ...base, alt: (isObject(over) && nonEmpty(over.alt)) || base.alt } : base;
    case "link":
      if (!isObject(base)) return base;
      return {
        ...base,
        label: (isObject(over) && nonEmpty(over.label)) || base.label,
        href: mapHref && typeof base.href === "string" ? mapHref(base.href) : base.href,
      };
    case "list": {
      const element = inner._zod.def.element;
      if (!element || !Array.isArray(base)) return base;
      return base.map((item, i) => localize(element, item, matchItem(over, item, i, meta.unique), options));
    }
    case "number":
    case "boolean":
    case "select":
      return base;
    default: {
      // A group, a list item or a block: walk its fields.
      const shape = shapeOf(inner);
      if (!shape || !isObject(base)) return base;
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(base)) {
        out[key] = shape[key] ? localize(shape[key], value, isObject(over) ? over[key] : undefined, options) : value;
      }
      return out;
    }
  }
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The translatable texts of a value, in the shape of a translation file: what a translator (or
 * the automatic translation) starts from. List items keep their id or unique key for matching.
 * With `base` (the same content in the default language, same structure), texts identical to it
 * are left out: they are not translated yet, and keep following the default language.
 */
export function translatable(schema: unknown, value: unknown, base?: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const { inner, meta } = peel(schema as Schema);
  const compare = base !== undefined;
  switch (meta?.kind) {
    case "text": {
      const text = isTranslatable(meta) ? nonEmpty(value) : undefined;
      return compare && text === base ? undefined : text;
    }
    case "richtext": {
      if (!Array.isArray(value) || !value.length) return undefined;
      const nodes = (value as RichNode[]).map(({ text, bold, italic, href }) => ({ text, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(href ? { href } : {}) }));
      return compare && sameJson(nodes, base) ? undefined : nodes;
    }
    case "image":
      return isObject(value) && nonEmpty(value.alt) && !(compare && isObject(base) && base.alt === value.alt) ? { alt: value.alt } : undefined;
    case "link":
      return isObject(value) && nonEmpty(value.label) && !(compare && isObject(base) && base.label === value.label) ? { label: value.label } : undefined;
    case "list": {
      const element = inner._zod.def.element;
      if (!element || !Array.isArray(value)) return undefined;
      const baseItems = Array.isArray(base) ? base : [];
      const items = value.map((item, i) => {
        const texts = translatable(element, item, compare ? (baseItems[i] ?? null) : undefined);
        if (!isObject(item)) return texts;
        const keyed: Record<string, unknown> = {};
        if (typeof item.id === "string") keyed.id = item.id;
        else if (meta.unique && item[meta.unique] !== undefined) keyed[meta.unique] = item[meta.unique];
        if (isObject(texts)) return { ...keyed, ...texts };
        // An item matched by its key needs no placeholder; one matched by position keeps its place.
        return Object.keys(keyed).length ? undefined : (texts ?? {});
      });
      const kept = items.some((i) => isObject(i) && Object.keys(i).length) || items.some((i) => i !== undefined && !isObject(i));
      if (!kept) return undefined;
      return items.some((i, n) => i === undefined && isObject(value[n]) && (typeof value[n].id === "string" || (meta.unique && value[n][meta.unique] !== undefined)))
        ? items.filter((i) => i !== undefined)
        : items;
    }
    case "number":
    case "boolean":
    case "select":
      return undefined;
    default: {
      const shape = shapeOf(inner);
      if (!shape || !isObject(value)) return undefined;
      const out: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(shape)) {
        const texts = translatable(field, value[key], compare ? (isObject(base) ? (base[key] ?? null) : null) : undefined);
        if (texts !== undefined) out[key] = texts;
      }
      return Object.keys(out).length ? out : undefined;
    }
  }
}

/** Same as localize() for a whole page: blocks are matched by id, the page's title and description translated. */
export function localizePage(registry: BlockRegistry, base: PageContent, over: unknown, options: LocalizeOptions = {}): PageContent {
  const page = isObject(over) ? over : {};
  const overBlocks = Array.isArray(page.blocks) ? page.blocks : [];
  const overMeta = isObject(page.meta) ? page.meta : {};
  const meta = base.meta && {
    ...base.meta,
    ...(nonEmpty(overMeta.title) ? { title: overMeta.title as string } : {}),
    ...(nonEmpty(overMeta.description) ? { description: overMeta.description as string } : {}),
  };
  return {
    ...(meta ? { meta } : {}),
    blocks: base.blocks.map((block) => {
      const definition = Object.hasOwn(registry, block.type) ? registry[block.type] : undefined;
      const match = overBlocks.find((b) => isObject(b) && b.id === block.id);
      if (!definition) return block;
      return { ...block, data: localize(definition.schema, block.data, isObject(match) ? match.data : undefined, options) as Record<string, unknown> };
    }),
  };
}

/** Translatable texts of a whole page, in the shape of a page translation file (see translatable() for `base`). */
export function pageTranslatable(registry: BlockRegistry, page: PageContent, base?: PageContent) {
  const blocks = page.blocks.flatMap((block) => {
    const definition = Object.hasOwn(registry, block.type) ? registry[block.type] : undefined;
    const from = base ? (base.blocks.find((b) => b.id === block.id)?.data ?? null) : undefined;
    const data = definition && translatable(definition.schema, block.data, from);
    return data ? [{ id: block.id, data }] : [];
  });
  const fresh = (key: "title" | "description") => {
    const text = nonEmpty(page.meta?.[key]);
    return text && !(base && base.meta?.[key] === text) ? { [key]: text } : {};
  };
  const meta = { ...fresh("title"), ...fresh("description") };
  return { ...(Object.keys(meta).length ? { meta } : {}), blocks };
}

// --- What the automatic translation has to translate ----------------------------------------------

export type TextChange = {
  /** Where the value goes, in the new default-language document (and its translation, same structure). */
  path: (string | number)[];
  kind: "text" | "richtext" | "alt" | "label";
  /** The new default-language value. */
  source: string | RichNode[];
};

const leafOf = (kind: TextChange["kind"], value: unknown): unknown => {
  if (kind === "alt") return isObject(value) ? value.alt : undefined;
  if (kind === "label") return isObject(value) ? value.label : undefined;
  return value;
};

/**
 * Translatable fields whose default-language value changed between `before` (published) and
 * `after` (being published), new fields included. A field whose translation was edited by hand in
 * the same publish (`draft` differs both from the published translation `draftBefore` and from the
 * new default-language text) is left alone: the hand-made translation wins.
 * `after` and `draft` share a structure; so do `before` and `draftBefore`.
 */
export function changedTexts(
  schema: unknown,
  values: { after: unknown; before: unknown; draft: unknown; draftBefore: unknown },
  path: (string | number)[] = [],
  out: TextChange[] = [],
): TextChange[] {
  const { after, before, draft, draftBefore } = values;
  if (after === undefined || after === null) return out;
  const { inner, meta } = peel(schema as Schema);
  const leaf = (kind: TextChange["kind"], source: unknown) => {
    const was = leafOf(kind, before);
    if (sameJson(source, was)) return;
    const mine = leafOf(kind, draft);
    const published = leafOf(kind, draftBefore);
    const handMade = mine !== undefined && !sameJson(mine, published) && !sameJson(mine, source);
    if (!handMade) out.push({ path: kind === "alt" ? [...path, "alt"] : kind === "label" ? [...path, "label"] : path, kind, source: source as string | RichNode[] });
  };
  switch (meta?.kind) {
    case "text":
      if (isTranslatable(meta) && nonEmpty(after)) leaf("text", after);
      return out;
    case "richtext":
      if (Array.isArray(after) && after.some((n) => isObject(n) && nonEmpty(n.text))) leaf("richtext", after);
      return out;
    case "image":
      if (isObject(after) && nonEmpty(after.alt)) leaf("alt", after.alt);
      return out;
    case "link":
      if (isObject(after) && nonEmpty(after.label)) leaf("label", after.label);
      return out;
    case "list": {
      const element = inner._zod.def.element;
      if (!element || !Array.isArray(after)) return out;
      after.forEach((item, i) =>
        changedTexts(
          element,
          {
            after: item,
            before: matchItem(before, item, i, meta.unique),
            draft: Array.isArray(draft) ? draft[i] : undefined,
            draftBefore: matchItem(draftBefore, item, i, meta.unique),
          },
          [...path, i],
          out,
        ),
      );
      return out;
    }
    case "number":
    case "boolean":
    case "select":
      return out;
    default: {
      const shape = shapeOf(inner);
      if (!shape || !isObject(after)) return out;
      const at = (value: unknown, key: string) => (isObject(value) ? value[key] : undefined);
      for (const [key, field] of Object.entries(shape)) {
        changedTexts(field, { after: after[key], before: at(before, key), draft: at(draft, key), draftBefore: at(draftBefore, key) }, [...path, key], out);
      }
      return out;
    }
  }
}

/** Same as changedTexts() for a whole page: blocks matched by id, title and description included. */
export function changedPageTexts(
  registry: BlockRegistry,
  values: { after: PageContent; before?: PageContent; draft?: PageContent; draftBefore?: PageContent },
): TextChange[] {
  const { after, before, draft, draftBefore } = values;
  const out: TextChange[] = [];
  for (const key of ["title", "description"] as const) {
    const source = nonEmpty(after.meta?.[key]);
    if (!source || source === before?.meta?.[key]) continue;
    const mine = draft?.meta?.[key];
    const handMade = mine !== undefined && mine !== draftBefore?.meta?.[key] && mine !== source;
    if (!handMade) out.push({ path: ["meta", key], kind: "text", source });
  }
  after.blocks.forEach((block, i) => {
    const definition = Object.hasOwn(registry, block.type) ? registry[block.type] : undefined;
    if (!definition) return;
    const find = (page: PageContent | undefined) => page?.blocks.find((b) => b.id === block.id)?.data;
    changedTexts(definition.schema, { after: block.data, before: find(before), draft: find(draft), draftBefore: find(draftBefore) }, ["blocks", i, "data"], out);
  });
  return out;
}

/** Immutable set at a path of plain objects and arrays. */
export function setAt(target: unknown, path: (string | number)[], value: unknown): unknown {
  if (!path.length) return value;
  const [key, ...rest] = path;
  if (Array.isArray(target)) {
    const copy = target.slice();
    copy[key as number] = setAt(copy[key as number], rest, value);
    return copy;
  }
  const obj = isObject(target) ? { ...target } : {};
  obj[key as string] = setAt(obj[key as string], rest, value);
  return obj;
}
