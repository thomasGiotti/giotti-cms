import type { FieldMeta } from "../blocks/fields.ts";

/**
 * Reads block schemas (built with the field helpers) to generate the settings panel. Schemas may
 * come from the canvas iframe, so this only uses their own methods and plain properties.
 */

type Schema = {
  _zod: { def: { type: string; innerType?: Schema; element?: Schema; out?: Schema; shape?: Record<string, Schema> } };
  meta?: () => FieldMeta | undefined;
  options?: string[];
  shape?: Record<string, Schema>;
};

type Base = { label: string; optional: boolean; hint?: string };
export type FieldInfo =
  | (Base & { kind: "text"; max?: number; permanent?: boolean; translate?: boolean })
  | (Base & { kind: "richtext" | "image" | "link" | "boolean" })
  | (Base & { kind: "number"; min?: number; max?: number; unit?: string })
  | (Base & { kind: "group"; fields: [string, FieldInfo][] })
  | (Base & { kind: "select"; options: { value: string; label: string }[] })
  | (Base & { kind: "list"; max?: number; editable: boolean; item: ItemInfo });
export type ItemInfo = { kind: "object"; fields: [string, FieldInfo][] } | { kind: "field"; field: FieldInfo };

function peel(schema: Schema) {
  let current = schema;
  let optional = false;
  let meta: FieldMeta | undefined;
  for (;;) {
    meta ??= current.meta?.();
    const { type, innerType } = current._zod.def;
    if ((type === "optional" || type === "default") && innerType) {
      // A default makes the field optional to the author, not to the editor.
      if (type === "optional") optional = true;
      current = innerType;
    } else return { inner: current, optional, meta };
  }
}

function shapeOf(schema: Schema) {
  return schema.shape ?? schema._zod.def.shape;
}

export function describeField(schema: unknown): FieldInfo | null {
  const { inner, optional, meta } = peel(schema as Schema);
  if (!meta) return null;
  const base = { label: meta.label, optional, ...(meta.hint ? { hint: meta.hint } : {}) };
  switch (meta.kind) {
    case "select":
      return {
        ...base,
        kind: "select",
        options: (inner.options ?? []).map((value) => ({ value, label: meta.labels?.[value] ?? value })),
      };
    case "list": {
      const element = inner._zod.def.element;
      const item = element && describeItem(element);
      return item ? { ...base, kind: "list", max: meta.max, editable: Boolean(meta.editable), item } : null;
    }
    case "text":
      return { ...base, kind: "text", max: meta.max, ...(meta.permanent ? { permanent: true } : {}), ...(meta.translate === false ? { translate: false } : {}) };
    case "number":
      return { ...base, kind: "number", min: meta.min, max: meta.max, unit: meta.unit };
    case "group": {
      const shape = shapeOf(inner);
      return shape ? { ...base, kind: "group", fields: describeObject(shape) } : null;
    }
    default:
      return { ...base, kind: meta.kind };
  }
}

function describeItem(schema: Schema): ItemInfo | null {
  const field = describeField(schema);
  if (field) return { kind: "field", field };
  const shape = shapeOf(peel(schema).inner);
  return shape ? { kind: "object", fields: describeObject(shape) } : null;
}

function describeObject(shape: Record<string, Schema>) {
  return Object.entries(shape).flatMap(([key, value]) => {
    const info = describeField(value);
    return info ? [[key, info] as [string, FieldInfo]] : [];
  });
}

/** Editable fields of a block schema, in declaration order. */
export function describeBlock(schema: unknown): [string, FieldInfo][] {
  const shape = shapeOf(peel(schema as Schema).inner);
  return shape ? describeObject(shape) : [];
}

/** Value given to a field when the editor adds it (an optional field, a list item). */
export function emptyValue(info: FieldInfo): unknown {
  switch (info.kind) {
    case "text":
      // An address cannot be guessed from its label: the author types it.
      return info.permanent ? "" : info.label;
    case "richtext":
      return [{ text: info.label }];
    case "image":
      // Invalid on purpose: the editor asks for a picture and an alt text before publishing.
      return { src: "", alt: "" };
    case "link":
      return { label: "En savoir plus", href: "/" };
    case "select":
      return info.options[0]?.value;
    case "list":
      return [];
    case "number":
      return info.min !== undefined && info.min > 0 ? info.min : 0;
    case "boolean":
      return false;
    case "group":
      return emptyObject(info.fields);
  }
}

function emptyObject(fields: [string, FieldInfo][]) {
  return Object.fromEntries(fields.filter(([, f]) => !f.optional).map(([key, f]) => [key, emptyValue(f)]));
}

export function emptyItem(item: ItemInfo): unknown {
  return item.kind === "field" ? emptyValue(item.field) : emptyObject(item.fields);
}

/** Short text describing a block in the structure list: its first non-empty text field. */
export function blockSummary(schema: unknown, data: Record<string, unknown>) {
  for (const [key, info] of describeBlock(schema)) {
    const value = data[key];
    if (info.kind === "text" && typeof value === "string" && value.trim()) return value;
  }
  return "";
}

export type ScopeInfo = {
  fields: [string, FieldInfo][];
  /** Labels from the root, e.g. ["Cuvées 3"]. */
  trail: string[];
  /** Set when the scope is an item of a list: lets the panel move or remove it. */
  item?: { listPath: string; index: number; list: Extract<FieldInfo, { kind: "list" }> };
};

/** Fields at a path of a data file ("" for the root, "cuvees.2" for an item, "legal" for a group). */
export function describeScope(schema: unknown, path: string): ScopeInfo | null {
  let fields: [string, FieldInfo][] | undefined = describeBlock(schema);
  let current: FieldInfo | undefined;
  let item: ScopeInfo["item"];
  const trail: string[] = [];
  const walked: string[] = [];
  for (const segment of path ? path.split(".") : []) {
    if (current?.kind === "list" && /^\d+$/.test(segment)) {
      if (current.item.kind !== "object") return null;
      item = { listPath: walked.join("."), index: Number(segment), list: current };
      trail[trail.length - 1] += ` ${Number(segment) + 1}`;
      fields = current.item.fields;
      current = undefined;
      walked.push(segment);
      continue;
    }
    const found: FieldInfo | undefined = fields?.find(([key]) => key === segment)?.[1];
    if (!found) return null;
    trail.push(found.label);
    walked.push(segment);
    item = undefined;
    if (found.kind === "group") {
      fields = found.fields;
      current = undefined;
    } else {
      current = found;
      fields = undefined;
    }
  }
  return fields ? { fields, trail, item } : null;
}

/** Labels of a field path within some fields: "images.3.alt" → ["Images 4", "texte alternatif"]. */
export function fieldTrail(fields: [string, FieldInfo][], path: string): string[] {
  const SUBFIELDS: Record<string, string> = { alt: "texte alternatif", src: "fichier", label: "texte", href: "adresse" };
  const parts: string[] = [];
  let current: FieldInfo | undefined;
  let level: [string, FieldInfo][] | undefined = fields;
  for (const segment of path.split(".")) {
    if (current?.kind === "list" && /^\d+$/.test(segment)) {
      parts[parts.length - 1] += ` ${Number(segment) + 1}`;
      level = current.item.kind === "object" ? current.item.fields : undefined;
      current = current.item.kind === "field" ? current.item.field : undefined;
      continue;
    }
    const found = level?.find(([key]) => key === segment)?.[1];
    if (found) {
      parts.push(found.label);
      current = found;
      level = found.kind === "group" ? found.fields : undefined;
    } else if (SUBFIELDS[segment]) parts.push(SUBFIELDS[segment]);
  }
  return parts;
}
