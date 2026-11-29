import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import blocks from "virtual:giotti-cms/blocks";
import config from "virtual:giotti-cms/config";
import data from "virtual:giotti-cms/data";
import Frame from "virtual:giotti-cms/frame";
import { BlockView } from "../blocks/BlockView.tsx";
import { pageSchema, type PageContent } from "../blocks/define.ts";
import { docKey, EditBridgeContext, parseDoc, SiteContext, type DocKey, type Route } from "../blocks/Editable.tsx";
import { imageRefs, withPictures } from "../blocks/images.ts";
import { createHrefMapper, localize, localizePage, pageTranslatable, translatable } from "../i18n.ts";
import { EditableImpl, StoreContext, useSelectableImpl } from "./EditableImpl.tsx";
import { FormatToolbar } from "./FormatToolbar.tsx";
import { resolveRoute, routeIn } from "./routes.ts";
import { blockIdOf, type Catalog, type EditorStore, type Issue, type SiteContent } from "./store.ts";
import { useUndoKeys } from "./undo-keys.ts";
import "./canvas.css";

/**
 * Runs inside the canvas iframe: any page of the site, rendered from the draft by the same
 * components as the public pages, inside the site's frame (header, footer), made editable through
 * the EditBridge. Following a link of the site shows that page here.
 */

const bridge = { Editable: EditableImpl, useSelectable: useSelectableImpl };
const pageBlocks = pageSchema(blocks);
const mapHref = createHrefMapper(config.pages, config.locales);

/** The shell does not load the site's blocks (nor their CSS): the canvas lends them. */
function catalog(): Catalog {
  return {
    pages: Object.fromEntries(Object.entries(config.pages).map(([id, page]) => [id, { label: page.label, url: page.url }])),
    blocks: Object.values(blocks).map(({ type, label, schema, defaults }) => ({ type, label, schema, defaults })),
    data: Object.fromEntries(Object.entries(data).map(([id, d]) => [id, { label: d.label, description: d.description, schema: d.schema, hidden: d.hidden }])),
    translation: {
      // The translated file keeps its texts and takes everything else from the default-language one.
      sync(key, base, translated, previous) {
        const { kind, id } = parseDoc(key);
        if (kind === "page") return localizePage(blocks, base as PageContent, pageTranslatable(blocks, translated as PageContent, previous as PageContent));
        const schema = data[id]?.schema;
        return schema ? localize(schema, base, translatable(schema, translated, previous ?? null)) : translated;
      },
      texts(key, value) {
        const { kind, id } = parseDoc(key);
        if (kind === "page") return value ? pageTranslatable(blocks, value as PageContent) : undefined;
        const schema = data[id]?.schema;
        return schema ? translatable(schema, value) : value;
      },
    },
    validate(content: SiteContent): Issue[] {
      const issues: Issue[] = [];
      for (const [key, value] of Object.entries(content) as [DocKey, unknown][]) {
        const { kind, id } = parseDoc(key);
        const schema = kind === "page" ? pageBlocks : data[id]?.schema;
        const result = schema?.safeParse(value);
        if (!result || result.success) continue;
        for (const issue of result.error.issues.slice(0, 50)) {
          const path = issue.path.map(String);
          // Blocks are addressed by id, so an issue stays attached to its block if blocks move.
          if (kind === "page" && path[0] === "blocks" && /^\d+$/.test(path[1] ?? "")) {
            const id = (value as PageContent).blocks[Number(path[1])]?.id;
            if (id) path[1] = `#${id}`;
          }
          issues.push({ doc: key, path: path.join("."), message: issue.message });
        }
      }
      return issues;
    },
  };
}

function Canvas({ store }: { store: EditorStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const { content, selected, focus, previews, route } = state;
  const page = route.page && Object.hasOwn(config.pages, route.page) ? route.page : undefined;
  // In another language, the canvas shows and edits that language's files ("page:accueil@en").
  const locale = route.locale && route.locale !== config.locales.default ? route.locale : undefined;
  const doc: DocKey | undefined = page ? docKey("page", page, locale) : undefined;

  const urls = (value: unknown) => {
    const out: Record<string, string> = {};
    for (const src of imageRefs(value)) if (!store.pictures[src]) out[src] = store.previewUrl(src);
    return out;
  };
  const current = doc ? (content[doc] as PageContent | undefined) : undefined;
  // `previews` changes when an image comes back from IndexedDB.
  const shown = useMemo(() => current && withPictures(current.blocks, store.pictures, urls(current.blocks)), [current, store, previews]);
  const siteData = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const id of Object.keys(data)) {
      const value = content[docKey("data", id, locale)] ?? content[docKey("data", id)];
      out[id] = withPictures(value, store.pictures, urls(value));
    }
    return out;
    // Data files are separate entries of `content`: recomputed when any file changes.
  }, [content, store, previews, locale]);
  const site = useMemo(
    () => ({ data: siteData, route, docLocale: locale, href: (href: string) => mapHref(href, route.locale ?? config.locales.default) }),
    [siteData, route, locale],
  );

  useEffect(() => {
    store.setCatalog(catalog());
  }, [store]);
  useUndoKeys(document, store);

  // Links of the site show their page in the canvas; nothing ever leaves the editor.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(".gcms-format")) return;
      // A FAQ question is edited, not folded: its answer stays visible.
      if (target.closest("summary")) e.preventDefault();
      // Editing a form label must not move the focus to its field.
      if (target.closest("label") && target.closest("[contenteditable]")) e.preventDefault();
      const link = target.closest("a[href]");
      if (!link) return;
      e.preventDefault();
      // Clicking a text or an image inside a link edits it.
      if (target.closest("[contenteditable], [data-gcms-image]")) return;
      const next = resolveRoute(link.getAttribute("href") ?? "", config.pages, config.locales);
      // Links in content are written in the default language: follow them in the language shown.
      const shown = store.getState().route.locale;
      const go = next && shown && !next.locale ? (routeIn(next, shown, config.pages, config.locales) ?? next) : next;
      if (go) store.navigate(go);
    };
    const submit = (e: Event) => e.target instanceof Element && !e.target.closest(".gcms-format") && e.preventDefault();
    document.addEventListener("click", click, true);
    document.addEventListener("submit", submit, true);
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("submit", submit, true);
    };
  }, [store]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.path]);

  useEffect(() => {
    const id = blockIdOf(focus?.scope ?? null);
    if (!focus?.scroll || !id) return;
    const target = document.querySelector(`[data-gcms-block="${CSS.escape(id)}"]`)?.firstElementChild;
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focus]);

  const selectedBlock = selected?.doc === doc ? blockIdOf(selected) : null;
  return (
    <StoreContext.Provider value={store}>
      <EditBridgeContext.Provider value={bridge}>
        <SiteContext.Provider value={site}>
          <Frame route={route}>
            {page && shown ? (
              shown.map((block) => (
                <div
                  key={block.id}
                  className={`gcms-block${block.id === selectedBlock ? " is-selected" : ""}`}
                  data-gcms-block={block.id}
                  onPointerDown={(e) => {
                    // An item inside the block (a wine…) may have selected itself first.
                    if (!(e.target as Element).closest("[data-gcms-selectable], [contenteditable]")) store.select({ doc: doc!, path: `blocks.#${block.id}.data` });
                  }}
                >
                  <BlockView page={page} block={block} />
                </div>
              ))
            ) : (
              <p className="gcms-empty">Cette page ne se modifie pas depuis l'éditeur.</p>
            )}
            {page && shown && !shown.length && <p className="gcms-empty">Page vide.</p>}
          </Frame>
          <FormatToolbar />
        </SiteContext.Provider>
      </EditBridgeContext.Provider>
    </StoreContext.Provider>
  );
}

declare global {
  interface Window {
    __giottiEditor?: { store: EditorStore };
  }
}

function parentStore(): EditorStore | undefined {
  try {
    return window.parent !== window ? window.parent.__giottiEditor?.store : undefined;
  } catch {
    return undefined;
  }
}

/** Mounted with client:only="react" by /admin/canvas, inside the shell's iframe. */
export default function CanvasApp() {
  const [store] = useState(parentStore);
  useEffect(() => {
    // Opened outside the editor shell: go to the shell, which owns the draft.
    if (!store) location.replace("/admin/edit");
  }, [store]);
  return store ? <Canvas store={store} /> : null;
}

