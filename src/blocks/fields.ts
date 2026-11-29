import { z } from "astro/zod";

/**
 * Field types usable in block schemas. Each helper returns a Zod schema that sanitizes on parse,
 * so the same schema protects the build, the editor and the publish API.
 */

export type RichNode = { text: string; bold?: boolean; italic?: boolean; href?: string };
export type RichText = RichNode[];
export type ImageRef = { src: string; alt: string };
export type LinkValue = { label: string; href: string };

export type FieldMeta = {
  label: string;
  kind: "text" | "richtext" | "image" | "link" | "select" | "list" | "number" | "boolean" | "group";
  /** list: maximum number of items. text: maximum length. number: maximum value. */
  max?: number;
  /** number: minimum value. */
  min?: number;
  /** number: unit shown after the input, e.g. "€". */
  unit?: string;
  /** Help shown under the field in the editor. */
  hint?: string;
  /** list: the client may add, remove and reorder items even when the site structure is locked. */
  editable?: boolean;
  /** text: once published, the value no longer changes in the editor (e.g. an address segment). */
  permanent?: boolean;
  /** select: label shown in the editor for each option. */
  labels?: Record<string, string>;
  /** text: false for values identical in every language (a phone number, a SIRET). Default true. */
  translate?: boolean;
  /** list: key whose value identifies an item (matches it across languages). */
  unique?: string;
};

const CONTROL_CHARS = new RegExp(
  "[" + ["0000-\\u001F", "007F-\\u009F", "200B-\\u200F", "202A-\\u202E", "2066-\\u2069", "FEFF"].map((r) => "\\u" + r).join("") + "]",
  "g",
);

/** Strips control and invisible formatting characters; keeps ordinary text untouched. */
export function sanitizePlainText(value: string) {
  return value.normalize("NFC").replace(CONTROL_CHARS, " ").replace(/ {2,}/g, " ").trim();
}

/** Same as sanitizePlainText but keeps single inner spaces at the edges of rich text runs. */
function sanitizeRun(value: string) {
  return value.normalize("NFC").replace(CONTROL_CHARS, " ").replace(/ {2,}/g, " ");
}

/** Links: site-relative paths, anchors, http(s), mailto and tel only. Never javascript: or data:. */
export function isSafeHref(href: string) {
  // Backslashes are rejected: browsers read "/\\evil.example" as "//evil.example".
  if (href.length > 2000 || /[\s<>"'`\\]/.test(href)) return false;
  if (/^\/(?!\/)/.test(href) || /^#[\w-]*$/.test(href)) return true;
  if (/^mailto:[^@\s]+@[^@\s]+$/.test(href) || /^tel:\+?[\d.()-]{3,20}$/.test(href)) return true;
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export const href = () => z.string().trim().refine(isSafeHref, "Lien non autorisé");

type Optional<O extends boolean, T extends z.ZodType> = O extends true ? z.ZodOptional<T> : T;
type TextOptions<O extends boolean> = { label: string; max?: number; optional?: O; hint?: string; permanent?: boolean; translate?: boolean };
/** Extra format check of a text field, e.g. a phone number. */
type Pattern = { regex: RegExp; message: string };

/** Wraps in .optional() when asked, keeping precise types for block authors. */
function finish<O extends boolean, T extends z.ZodType>(schema: T, optional: O | undefined, meta: FieldMeta) {
  return (optional ? schema.optional() : schema).meta(meta) as Optional<O, T>;
}

export function text<O extends boolean = false>({ label, max = 300, optional, hint, pattern, permanent, translate }: TextOptions<O> & { pattern?: Pattern }) {
  const base = z.string().max(max * 2).transform(sanitizePlainText);
  let inner = optional ? z.string().max(max) : z.string().min(1, "Champ obligatoire").max(max);
  if (pattern) inner = inner.regex(pattern.regex, pattern.message);
  // A value with an imposed format (phone, year, postcode…) is the same in every language.
  const translated = translate ?? !pattern;
  return finish(base.pipe(inner), optional, { label, kind: "text", max, hint, ...(permanent ? { permanent } : {}), ...(translated ? {} : { translate: false }) });
}

/** Address segment, e.g. the "carpe-diem" of /vins/carpe-diem. */
export function slug({ label, hint }: { label: string; hint?: string }) {
  return text({
    label,
    max: 60,
    hint: hint ?? "Minuscules, chiffres et tirets, sans accent. Ne peut plus changer une fois publiée.",
    permanent: true,
    pattern: { regex: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: "Minuscules, chiffres et tirets uniquement (ex. carpe-diem)" },
  });
}

type NumberOptions<O extends boolean> = { label: string; min: number; max: number; integer?: boolean; unit?: string; optional?: O; hint?: string };

export function number<O extends boolean = false>({ label, min, max, integer, unit, optional, hint }: NumberOptions<O>) {
  const message = `Nombre entre ${min} et ${max}`;
  let schema = z.number({ error: (issue) => (issue.input === undefined ? "Nombre obligatoire" : "Nombre attendu, ex. 12,50") }).min(min, message).max(max, message);
  if (integer) schema = schema.int("Nombre entier attendu");
  return finish(schema, optional, { label, kind: "number", min, max, unit, hint });
}

export function boolean({ label, hint }: { label: string; hint?: string }) {
  return z.boolean().default(false).meta({ label, kind: "boolean", hint } satisfies FieldMeta);
}

/** A titled set of fields, stored as a nested object. */
export function group<T extends z.ZodRawShape>(shape: T, { label }: { label: string }) {
  return z.strictObject(shape).meta({ label, kind: "group" } satisfies FieldMeta);
}

/** Inline rich text: bold, italic and links only, stored as a small AST (never HTML). */
export function richtext<O extends boolean = false>({ label, max = 5000, optional }: TextOptions<O>) {
  const node = z.strictObject({
    text: z.string().max(max).transform(sanitizeRun),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    href: href().optional(),
  });
  const schema = z
    .array(node)
    .max(200)
    .transform(normalizeRich)
    .refine((nodes) => nodes.reduce((n, x) => n + x.text.length, 0) <= max, "Texte trop long")
    .refine((nodes) => optional || nodes.some((x) => x.text.trim()), "Champ obligatoire");
  return finish(schema, optional, { label, kind: "richtext" });
}

/** Merges adjacent runs with the same formatting, drops empty runs and trims the ends. */
export function normalizeRich(nodes: RichNode[]): RichText {
  const out: RichNode[] = [];
  for (const raw of nodes) {
    if (!raw.text) continue;
    const node: RichNode = { text: raw.text };
    if (raw.bold) node.bold = true;
    if (raw.italic) node.italic = true;
    if (raw.href) node.href = raw.href;
    const prev = out[out.length - 1];
    if (prev && prev.bold === node.bold && prev.italic === node.italic && prev.href === node.href) prev.text += node.text;
    else out.push(node);
  }
  if (out.length) {
    out[0].text = out[0].text.replace(/^\s+/, "");
    out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, "");
  }
  return out.filter((n) => n.text);
}

export const IMAGE_SRC = /^src\/assets\/(?:[A-Za-z0-9][A-Za-z0-9_-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp)$/i;

export function image<O extends boolean = false>({ label, optional }: { label: string; optional?: O }) {
  const schema = z.strictObject({
    src: z
      .string()
      .max(200)
      .refine((s) => s !== "", { message: "Choisissez une image", abort: true })
      .regex(IMAGE_SRC, "Image non autorisée")
      .refine((s) => !s.includes(".."), "Image non autorisée"),
    alt: z.string().max(400).transform(sanitizePlainText).pipe(z.string().min(1, "Texte alternatif obligatoire").max(300)),
  });
  return finish(schema, optional, { label, kind: "image" });
}

export function link<O extends boolean = false>({ label, optional }: { label: string; optional?: O }) {
  const schema = z.strictObject({
    label: z.string().max(200).transform(sanitizePlainText).pipe(z.string().min(1).max(120)),
    href: href(),
  });
  return finish(schema, optional, { label, kind: "link" });
}

type SelectOptions<T extends readonly [string, ...string[]]> = {
  label: string;
  options: T;
  fallback: T[number];
  labels?: Partial<Record<T[number], string>>;
};

export function select<const T extends readonly [string, ...string[]]>({ label, options, fallback, labels }: SelectOptions<T>) {
  return z.enum(options).default(fallback).meta({ label, kind: "select", labels: labels as Record<string, string> } satisfies FieldMeta);
}

type ListOptions = {
  label: string;
  max?: number;
  /** Key whose value must differ between items, e.g. the slug of a wine. */
  unique?: string;
  /**
   * Lets the client add, remove and reorder items (a gallery, wines, events). By default the
   * number and order of items are part of the site structure, which only the developer changes.
   */
  editable?: boolean;
};

export function list<T extends z.ZodType>(item: T, { label, max = 30, unique, editable }: ListOptions) {
  let schema = z.array(item).max(max, `${max} éléments au plus`);
  if (unique) {
    // Reported on the duplicate's own field, so the editor can point at it.
    schema = schema.superRefine((items, ctx) => {
      const seen = new Map<unknown, number>();
      items.forEach((item, i) => {
        const value = (item as Record<string, unknown>)?.[unique];
        const first = seen.get(value);
        if (first === undefined) seen.set(value, i);
        else ctx.addIssue({ code: "custom", path: [i, unique], message: `Déjà utilisé par l'élément ${first + 1} : chaque valeur doit être unique` });
      });
    });
  }
  return schema.meta({ label, kind: "list", max, ...(editable ? { editable } : {}), ...(unique ? { unique } : {}) } satisfies FieldMeta);
}
