import { z } from "astro/zod";

/**
 * Site data edited through forms (contact details, prices, FAQ…), as opposed to pages built from
 * blocks. Each entry is one JSON file, read by the site's own code wherever it needs the values.
 */

export type DataDefinition<S extends z.ZodType = z.ZodType> = {
  /** Shown in the admin, e.g. "Coordonnées et horaires". */
  label: string;
  /** One line under the label in the admin: where these values appear on the site. */
  description?: string;
  /** JSON file, relative to the project root, under src/content/. */
  file: string;
  /** Root object of the form; build it with `fields` (rich text is not supported here). */
  schema: S;
  /**
   * Edited by a dedicated admin tool (option `tools`), not by the generic forms: left out of
   * « Informations du site ». Still validated and published by the CMS.
   */
  hidden?: boolean;
};

export type DataRegistry = Record<string, DataDefinition>;

export const DATA_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATA_FILE = /^src\/content\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/;

/** Checked when the site's data module loads, so a bad path fails the build, not a request. */
export function defineData<S extends z.ZodType>(definition: DataDefinition<S>): DataDefinition<S> {
  if (!DATA_FILE.test(definition.file)) {
    throw new Error(`[giotti-cms] Fichier de données invalide : ${definition.file} (attendu : src/content/….json)`);
  }
  return definition;
}

/** Validates a data file at build time; an invalid file stops the build with a readable message. */
export function parseData<S extends z.ZodType>(definition: DataDefinition<S>, raw: unknown): z.output<S> {
  const result = definition.schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n  ");
    throw new Error(`[giotti-cms] Contenu invalide dans ${definition.file} :\n  ${issues}`);
  }
  return result.data;
}
