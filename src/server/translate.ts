import type { RichNode } from "../blocks/fields.ts";
import { normalizeRich } from "../blocks/fields.ts";
import { setAt, type TextChange } from "../i18n.ts";

/**
 * Automatic translation at publish time, through DeepL (free or paid API key, DEEPL_API_KEY).
 * Only the default-language texts that changed are sent; the result is laid on the translation
 * like a hand-made one. Rich text keeps its bold, italic and links: it travels as XML tags DeepL
 * leaves in place, and link addresses never leave the server (they are referenced by number).
 */

export type Translator = (texts: string[], target: string) => Promise<string[]>;

export class TranslateError extends Error {
  name = "TranslateError";
}

/** DeepL language code of a site locale: British English for "en" (the site sells in Europe). */
export const DEEPL_TARGETS: Record<string, string> = { en: "EN-GB", pt: "PT-PT", zh: "ZH-HANS" };
const targetOf = (locale: string) => DEEPL_TARGETS[locale] ?? locale.toUpperCase();

const MAX_TEXTS = 50;
/** Below DeepL's 128 KiB request limit, with room for the JSON around the texts. */
const MAX_CHARS = 60_000;

/**
 * DeepL client. A free key ends with ":fx" and uses api-free.deepl.com. `context` describes the
 * site (it is not translated nor billed) so that "cuvée", "chai" or "robe" read as wine terms.
 */
export function deepl({ key, source, context, fetchImpl = fetch }: { key: string; source: string; context?: string; fetchImpl?: typeof fetch }): Translator {
  const base = key.endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  return async (texts, locale) => {
    const out: string[] = [];
    for (let start = 0; start < texts.length; ) {
      let end = start;
      let size = 0;
      while (end < texts.length && end - start < MAX_TEXTS && (end === start || size + texts[end].length <= MAX_CHARS)) size += texts[end++].length;
      const res = await fetchImpl(`${base}/v2/translate`, {
        method: "POST",
        headers: { authorization: `DeepL-Auth-Key ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          text: texts.slice(start, end),
          source_lang: source.toUpperCase(),
          target_lang: targetOf(locale),
          tag_handling: "xml",
          ...(context ? { context } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 456) throw new TranslateError("quota DeepL du mois atteint");
      if (res.status === 403) throw new TranslateError("clé DeepL refusée (DEEPL_API_KEY)");
      if (res.status === 429 || res.status >= 500) throw new TranslateError(`DeepL indisponible (${res.status})`);
      if (!res.ok) throw new TranslateError(`DeepL a répondu ${res.status}`);
      const body = (await res.json().catch(() => null)) as { translations?: { text?: unknown }[] } | null;
      const translated = body?.translations?.map((t) => (typeof t.text === "string" ? t.text : ""));
      if (!translated || translated.length !== end - start) throw new TranslateError("réponse DeepL inattendue");
      out.push(...translated);
      start = end;
    }
    return out;
  };
}

// --- Texts as XML for the translator --------------------------------------------------------------

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");

/** Rich text → "<b>Kalon</b>, le cœur" with links as <a n="0">…</a> (addresses kept aside). */
export function richToXml(nodes: RichNode[]): { xml: string; hrefs: string[] } {
  const hrefs: string[] = [];
  const xml = nodes
    .map((node) => {
      let s = escapeXml(node.text);
      if (node.bold) s = `<b>${s}</b>`;
      if (node.italic) s = `<i>${s}</i>`;
      if (node.href) s = `<a n="${hrefs.push(node.href) - 1}">${s}</a>`;
      return s;
    })
    .join("");
  return { xml, hrefs };
}

/** Back from richToXml(); null when the translator returned tags it should not have. */
export function xmlToRich(xml: string, hrefs: string[]): RichNode[] | null {
  const nodes: RichNode[] = [];
  const open: { tag: string; href?: string }[] = [];
  const re = /<(\/?)(b|i|a)(?:\s+n="(\d+)")?\s*>|([^<]+)|(<)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[5]) return null;
    if (m[4] !== undefined) {
      const node: RichNode = { text: unescapeXml(m[4]) };
      if (open.some((t) => t.tag === "b")) node.bold = true;
      if (open.some((t) => t.tag === "i")) node.italic = true;
      const link = open.find((t) => t.tag === "a");
      if (link?.href) node.href = link.href;
      nodes.push(node);
    } else if (m[1]) {
      const at = open.map((t) => t.tag).lastIndexOf(m[2]);
      if (at < 0) return null;
      open.splice(at, 1);
    } else {
      const href = m[2] === "a" ? hrefs[Number(m[3])] : undefined;
      if (m[2] === "a" && href === undefined) return null;
      open.push({ tag: m[2], href });
    }
  }
  return open.length ? null : normalizeRich(nodes);
}

/**
 * Translates `changes` and writes each result into `translated` (same structure as the new
 * default-language document). Returns the updated translation.
 */
export async function applyTranslations(translated: unknown, changes: TextChange[], locale: string, translate: Translator): Promise<unknown> {
  if (!changes.length) return translated;
  const payload = changes.map((c) => (c.kind === "richtext" ? richToXml(c.source as RichNode[]) : { xml: escapeXml(c.source as string), hrefs: [] }));
  const results = await translate(
    payload.map((p) => p.xml),
    locale,
  );
  let out = translated;
  changes.forEach((change, i) => {
    if (change.kind === "richtext") {
      // Formatting lost if the translator mangled the tags: the text alone is better than nothing.
      const rich = xmlToRich(results[i], payload[i].hrefs) ?? [{ text: unescapeXml(results[i].replace(/<[^>]*>/g, "")) }];
      out = setAt(out, change.path, rich);
    } else {
      out = setAt(out, change.path, unescapeXml(results[i].replace(/<[^>]*>/g, "")).trim());
    }
  });
  return out;
}
