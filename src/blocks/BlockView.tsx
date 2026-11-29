import registry from "virtual:giotti-cms/blocks";
import type { BlockInstance } from "./define.ts";
import { useContext } from "react";
import { docKey, ScopeContext, SiteContext, type ScopeValue } from "./Editable.tsx";

/** Renders one block of a page with the host's registry. Used by the public renderer and the editor. */
export function BlockView({ page, block }: { page: string; block: BlockInstance }) {
  const docLocale = useContext(SiteContext)?.docLocale;
  const definition = Object.hasOwn(registry, block.type) ? registry[block.type] : undefined;
  if (!definition) return null;
  const Component = definition.component;
  const scope: ScopeValue = { doc: docKey("page", page, docLocale), path: `blocks.#${block.id}.data`, data: block.data };
  return (
    <ScopeContext.Provider value={scope}>
      <Component data={block.data} />
    </ScopeContext.Provider>
  );
}
