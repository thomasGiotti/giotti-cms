/** Public API for block authors: `import { defineBlock, Editable, fields } from "@giotti/cms/blocks"`. */
export * as fields from "./fields.ts";
export type { ImageRef, LinkValue, RichNode, RichText } from "./fields.ts";
export { defineBlock, pageFileSchema, pageSchema } from "./define.ts";
export type { BlockDefinition, BlockInstance, BlockProps, BlockRegistry, PageContent } from "./define.ts";
export { DataScope, docKey, Editable, getPath, parseDoc, renderRich, useData, useEditing, useHref, useLocale, useRoute, useScope, useSelectable, WithScope } from "./Editable.tsx";
export type { DocKey, EditableProps, Route, Scope, ScopeValue } from "./Editable.tsx";
export { Picture } from "./Picture.tsx";
export type { PictureData, ResolvedImage } from "./Picture.tsx";
// Schemas only: the default components (and their CSS) live in "@giotti/cms/blocks/defaults".
export * from "./defaults/schemas.ts";
