import type { ComponentType } from "react";
import { z } from "astro/zod";

export type BlockProps<T = Record<string, unknown>> = {
  /** Block data, with image fields resolved for rendering (see ResolvedImage). */
  data: T;
};

export type BlockDefinition<S extends z.ZodType = z.ZodType> = {
  type: string;
  /** Shown in the editor ("Ajouter un bloc"). */
  label: string;
  schema: S;
  /** Content of a freshly added block. Must pass the schema. */
  defaults: () => z.input<S>;
  /** Same component for the public site (server-rendered, no JS) and the editor. */
  component: ComponentType<BlockProps<any>>;
};

export type BlockRegistry = Record<string, BlockDefinition>;

export function defineBlock<S extends z.ZodType>(block: BlockDefinition<S>): BlockDefinition<S> {
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(block.type)) throw new Error(`Type de bloc invalide : ${block.type}`);
  return block;
}

export type BlockInstance = { id: string; type: string; data: Record<string, unknown> };
export type PageContent = {
  meta?: { title?: string; description?: string };
  blocks: BlockInstance[];
};

export const BLOCK_ID = /^[a-z0-9]{6,24}$/;
export const MAX_BLOCKS = 60;

const meta = z
  .strictObject({
    title: z.string().max(120).optional(),
    description: z.string().max(320).optional(),
  })
  .optional();

/**
 * Loose shape used by the host's content collection: it only checks the envelope. Block data is
 * validated against the registry by the renderer (build) and by the publish API (server).
 */
export const pageFileSchema = z.object({
  meta,
  blocks: z.array(z.object({ id: z.string(), type: z.string(), data: z.record(z.string(), z.unknown()) })),
});

/** Strict schema of a whole page for a given registry. */
export function pageSchema(registry: BlockRegistry): z.ZodType<PageContent> {
  const variants = Object.values(registry).map((block) =>
    z.strictObject({ id: z.string().regex(BLOCK_ID), type: z.literal(block.type), data: block.schema }),
  );
  if (!variants.length) throw new Error("Aucun bloc enregistré");
  const block = variants.length === 1 ? variants[0] : z.discriminatedUnion("type", variants as [typeof variants[0], ...typeof variants]);
  // Block data is typed per block; at page level it is a plain record.
  const schema = z.strictObject({
    meta,
    blocks: z
      .array(block)
      .max(MAX_BLOCKS)
      .refine((blocks) => new Set(blocks.map((b) => b.id)).size === blocks.length, "Identifiants de blocs en double"),
  });
  return schema as unknown as z.ZodType<PageContent>;
}

export function newBlockId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("") + Date.now().toString(36).slice(-4);
}
