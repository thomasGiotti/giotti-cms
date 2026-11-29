/** Public API for site data: `import { defineData, parseData, fields } from "@giotti/cms/data"`. */
export * as fields from "../blocks/fields.ts";
export type { ImageRef } from "../blocks/fields.ts";
export { DATA_ID, defineData, parseData } from "./define.ts";
export type { DataDefinition, DataRegistry } from "./define.ts";
