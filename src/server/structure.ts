import type { BlockRegistry, PageContent } from "../blocks/define.ts";
import { describeBlock, type FieldInfo } from "../editor/schema-info.ts";

/**
 * When the site structure is locked, a publish may change content (texts, rich texts, images,
 * numbers, check boxes) but not the structure the developer built: blocks, optional fields,
 * layout settings (selects), link addresses, published addresses (permanent texts) and the
 * items of lists that are not marked `editable`. Both sides are schema-parsed before comparing.
 */

export type StructureIssue = { path: string; message: string };

type Data = Record<string, unknown> | undefined;

function compareFields(fields: [string, FieldInfo][], before: Data, after: Data, prefix: string, out: StructureIssue[]) {
  for (const [key, info] of fields) compareField(info, before?.[key], after?.[key], `${prefix}${key}`, out);
}

function compareField(info: FieldInfo, before: unknown, after: unknown, path: string, out: StructureIssue[]) {
  if ((before === undefined) !== (after === undefined)) {
    out.push({ path, message: before === undefined ? "Champ ajouté : réservé au développeur" : "Champ retiré : réservé au développeur" });
    return;
  }
  if (after === undefined) return;
  switch (info.kind) {
    case "select":
      if (after !== before) out.push({ path, message: "Réglage de mise en page : réservé au développeur" });
      return;
    case "link":
      if ((after as { href?: unknown }).href !== (before as { href?: unknown }).href) {
        out.push({ path: `${path}.href`, message: "Adresse du lien : réservée au développeur" });
      }
      return;
    case "text":
      if (info.permanent && after !== before) out.push({ path, message: "Adresse déjà publiée : elle ne peut plus changer" });
      return;
    case "group":
      compareFields(info.fields, before as Data, after as Data, `${path}.`, out);
      return;
    case "list": {
      // An editable list is the client's own content: anything inside it may change.
      if (info.editable) return;
      const a = Array.isArray(after) ? after : [];
      const b = Array.isArray(before) ? before : [];
      if (a.length !== b.length) {
        out.push({ path, message: "Ajout ou suppression d'éléments : réservé au développeur" });
        return;
      }
      a.forEach((item, i) => {
        if (info.item.kind === "object") compareFields(info.item.fields, b[i] as Data, item as Data, `${path}.${i}.`, out);
        else compareField(info.item.field, b[i], item, `${path}.${i}`, out);
      });
      return;
    }
    default:
      // text, richtext, image, number, boolean: content.
      return;
  }
}

/** Structure changes between two versions of a data file. */
export function dataStructureChanges(schema: unknown, before: unknown, after: unknown): StructureIssue[] {
  const out: StructureIssue[] = [];
  compareFields(describeBlock(schema), before as Data, after as Data, "", out);
  return out;
}

/** Structure changes between two versions of a page: same blocks in the same order, then fields. */
export function pageStructureChanges(registry: BlockRegistry, before: PageContent, after: PageContent): StructureIssue[] {
  const ids = (page: PageContent) => page.blocks.map((b) => `${b.type}:${b.id}`).join(",");
  if (ids(before) !== ids(after)) return [{ path: "blocks", message: "Blocs ajoutés, retirés ou déplacés : réservé au développeur" }];
  const out: StructureIssue[] = [];
  after.blocks.forEach((block, i) => {
    const schema = registry[block.type]?.schema;
    if (schema) compareFields(describeBlock(schema), before.blocks[i].data, block.data, `blocks.${i}.data.`, out);
  });
  return out;
}
