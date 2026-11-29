import { getPath, parseDoc, type DocKey, type Route, type Scope } from "../blocks/scope.ts";
import { newBlockId, type BlockInstance, type PageContent } from "../blocks/define.ts";
import { imageRefs } from "../blocks/images.ts";
import type { PictureData } from "../blocks/Picture.tsx";
import type { UploadLimits } from "./images.ts";
import { clearUploads, deleteUpload, loadUpload, saveUpload } from "./uploads-db.ts";

/**
 * Draft of the whole site (every page and data file), owned by the editor shell and read by the
 * canvas iframe (same origin). Nothing leaves the browser until "Publier"; the draft is mirrored to
 * localStorage (and new images to IndexedDB) so work survives a crash, a closed tab or an expired
 * session. Publishing commits every changed file at once.
 */

export type PublishStatus =
  | { kind: "idle" }
  | { kind: "publishing" }
  | { kind: "published"; at: number; /** Published, with a problem worth knowing (translation failed). */ notice?: string }
  | { kind: "error"; message: string; details?: { path: string; message: string }[] };

export type SiteContent = Record<DocKey, unknown>;

/** A validation problem, at a path of a file ("blocks.#abc.data.title", "cuvees.2.price"). */
export type Issue = { doc: DocKey; path: string; message: string };

/** What the shell knows about blocks and data files. Provided by the canvas, which loads them. */
export type BlockType = { type: string; label: string; schema: unknown; defaults: () => unknown };
export type DataType = { label: string; description?: string; schema: unknown; hidden?: boolean };
export type PageType = { label: string; url?: string };
export type Catalog = {
  pages: Record<string, PageType>;
  blocks: BlockType[];
  data: Record<string, DataType>;
  validate: (content: SiteContent) => Issue[];
  /** Files in other languages ("page:accueil@en"), see src/i18n.ts. */
  translation: {
    /**
     * The translated file laid again over its new default-language file (after a structure, price
     * or text change). `previous` is the default-language file it was laid over: texts still equal
     * to it were not translated, and follow the new one.
     */
    sync: (key: DocKey, base: unknown, translated: unknown, previous: unknown) => unknown;
    /** Its texts only: what a translated file adds, used to tell whether it changed. */
    texts: (key: DocKey, value: unknown) => unknown;
  };
};

export type FocusRequest = { scope: Scope; field?: string; scroll: boolean; n: number };

export type EditorState = {
  content: SiteContent;
  /** Last published version of each file, to compute "dirty" and to discard changes. */
  base: SiteContent;
  shas: Record<DocKey, string>;
  /** Files that differ from their published version. */
  changed: DocKey[];
  dirty: boolean;
  status: PublishStatus;
  selected: Scope | null;
  /** Asks the canvas to scroll to a scope, and the panel to focus a field. */
  focus: FocusRequest | null;
  history: { undo: number; redo: number };
  catalog: Catalog | null;
  /** Page shown in the canvas. */
  route: Route;
  /** Bumped when an image preview becomes available. */
  previews: number;
};

export type EditorInit = {
  docs: Record<DocKey, { content: unknown; sha: string }>;
  pictures: Record<string, PictureData>;
  limits: UploadLimits;
  route: Route;
  /** See CmsOptions.structure. The server enforces it; the editor only hides what it refuses. */
  structure?: "locked" | "editable";
  /** Separates drafts of different sites served from the same origin (dev). */
  draftKey?: string;
};

export type SavedDraft = { shas: Record<DocKey, string>; content: SiteContent; savedAt: number };
export type PendingUpload = { src: string; blob: Blob };

type PathKey = string | number;

/** Values may come from the canvas iframe (another JS realm): re-create them in this one. */
const clone = <T,>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** Immutable set; `undefined` removes an object key; "#<id>" addresses the array item with that id. */
function setIn(target: unknown, path: PathKey[], value: unknown): unknown {
  if (!path.length) return value;
  const [key, ...rest] = path;
  if (Array.isArray(target)) {
    const index = typeof key === "string" && key.startsWith("#") ? target.findIndex((item) => item?.id === key.slice(1)) : Number(key);
    if (index < 0) return target;
    const copy = target.slice();
    copy[index] = setIn(copy[index], rest, value);
    return copy;
  }
  const obj = { ...((target && typeof target === "object" ? target : {}) as Record<string, unknown>) };
  const next = setIn(obj[key], rest, value);
  if (next === undefined) delete obj[key];
  else obj[key] = next;
  return obj;
}

const split = (path: string): PathKey[] => (path ? path.split(".") : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const docKeys = (content: SiteContent) => Object.keys(content) as DocKey[];
/** "page:accueil@en" → "page:accueil". */
const baseKey = (key: DocKey) => key.replace(/@[^@:]+$/, "") as DocKey;

const HISTORY_LIMIT = 100;
/** Keystrokes in the same field within this delay are a single undo step. */
const COALESCE_MS = 1000;
const UPLOADS = "site";

export const blockScope = (doc: DocKey, id: string): Scope => ({ doc, path: `blocks.#${id}.data` });
/** The block id of a block scope, null for other scopes. */
export const blockIdOf = (scope: Scope | null) => (scope && /^blocks\.#([^.]+)\.data$/.exec(scope.path)?.[1]) ?? null;
export const sameScope = (a: Scope | null, b: Scope | null) => Boolean(a && b && a.doc === b.doc && a.path === b.path);

export function createEditorStore(init: EditorInit, storage: Storage | null = globalThis.localStorage ?? null) {
  const draftKey = `giotti-cms:draft:${init.draftKey ?? "site"}`;
  const content = Object.fromEntries(Object.entries(init.docs).map(([key, doc]) => [key, doc.content])) as SiteContent;
  const shas = Object.fromEntries(Object.entries(init.docs).map(([key, doc]) => [key, doc.sha])) as Record<DocKey, string>;
  let state: EditorState = {
    content,
    base: content,
    shas,
    changed: [],
    dirty: false,
    status: { kind: "idle" },
    selected: null,
    focus: null,
    history: { undo: 0, redo: 0 },
    catalog: null,
    route: init.route,
    previews: 0,
  };
  const listeners = new Set<() => void>();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let past: SiteContent[] = [];
  let future: SiteContent[] = [];
  let lastEdit = { key: "", at: 0 };
  let focusCount = 0;

  /** New images not published yet, by path. `sent` ones are kept only for their preview. */
  const uploads = new Map<string, { blob: Blob; url: string; sent: boolean }>();
  const looked = new Set<string>();

  /** A translated file only changes with its texts; the rest follows its default-language file. */
  function differs(key: DocKey) {
    const translation = parseDoc(key).locale ? state.catalog?.translation : undefined;
    if (translation) return !same(translation.texts(key, state.content[key]), translation.texts(key, state.base[key]));
    return !same(state.content[key], state.base[key]);
  }

  /** After a change of default-language files, their translations take the new structure and values. */
  function withTranslations(next: SiteContent): SiteContent {
    const translation = state.catalog?.translation;
    if (!translation) return next;
    let out = next;
    for (const key of docKeys(next)) {
      if (!parseDoc(key).locale) continue;
      const base = baseKey(key);
      if (next[base] === state.content[base]) continue;
      out = { ...out, [key]: translation.sync(key, next[base], next[key], state.content[base]) };
    }
    return out;
  }

  function emit(next: Partial<EditorState>) {
    const contentChanged = next.content !== undefined && next.content !== state.content;
    state = { ...state, ...next, history: { undo: past.length, redo: future.length } };
    if (contentChanged || next.base || next.catalog) {
      state.changed = docKeys(state.content).filter(differs);
      state.dirty = state.changed.length > 0;
    }
    if (state.selected && getPath(state.content[state.selected.doc], state.selected.path) === undefined) state.selected = null;
    for (const listener of listeners) listener();
    if (contentChanged) {
      scheduleSave();
      void restoreUploads();
    }
  }

  /** Every content change goes through here, so it can be undone. */
  function change(next: SiteContent, key = "") {
    const now = Date.now();
    if (!(key && key === lastEdit.key && now - lastEdit.at < COALESCE_MS)) {
      past.push(state.content);
      if (past.length > HISTORY_LIMIT) past.shift();
    }
    future = [];
    lastEdit = { key, at: now };
    emit({ content: withTranslations(next), status: { kind: "idle" } });
  }

  function setDoc(doc: DocKey, path: PathKey[], value: unknown, key = "") {
    if (!Object.hasOwn(state.content, doc)) return;
    change({ ...state.content, [doc]: setIn(state.content[doc], path, clone(value)) }, key);
  }

  function scheduleSave() {
    if (!storage) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        if (state.dirty) {
          // A translated file follows its default-language file: saved with it when that one changed.
          const keys = docKeys(state.content).filter((key) => state.changed.includes(key) || (parseDoc(key).locale && state.changed.includes(baseKey(key))));
          const changed = Object.fromEntries(keys.map((key) => [key, state.content[key]])) as SiteContent;
          const draft: SavedDraft = { shas: state.shas, content: changed, savedAt: Date.now() };
          storage.setItem(draftKey, JSON.stringify(draft));
        } else storage.removeItem(draftKey);
      } catch {
        // Storage full or disabled: the in-memory draft still works.
      }
    }, 300);
  }

  /** Images of a restored draft come back from IndexedDB. */
  async function restoreUploads() {
    const wanted = [...imageRefs(state.content)].filter((src) => !init.pictures[src] && !uploads.has(src) && !looked.has(src));
    if (!wanted.length) return;
    wanted.forEach((src) => looked.add(src));
    let found = 0;
    for (const src of wanted) {
      const blob = await loadUpload(UPLOADS, src);
      if (blob && !uploads.has(src)) {
        uploads.set(src, { blob, url: URL.createObjectURL(blob), sent: false });
        found++;
      }
    }
    if (found) emit({ previews: state.previews + 1 });
  }

  const page = (doc: DocKey) => state.content[doc] as PageContent;
  const blockIndex = (doc: DocKey, id: string) => page(doc)?.blocks.findIndex((b) => b.id === id) ?? -1;
  const withBlocks = (doc: DocKey, blocks: BlockInstance[]): SiteContent => ({ ...state.content, [doc]: { ...page(doc), blocks } });

  const store = {
    pictures: init.pictures,
    limits: init.limits,
    structure: init.structure ?? "locked",
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Called by the canvas once the site's blocks and data definitions are loaded. */
    setCatalog(catalog: Catalog) {
      emit({ catalog });
    },

    /** The page shown in the canvas. */
    navigate(route: Route) {
      if (route.path !== state.route.path) emit({ route, selected: null, focus: null });
    },

    /** Updates one field of a scope, e.g. setField(scope, "steps.0.title", "La taille"). `undefined` removes it. */
    setField(scope: Scope, field: string, value: unknown) {
      setDoc(scope.doc, [...split(scope.path), ...split(field)], value, `${scope.doc}:${scope.path}:${field}`);
    },

    setMeta(doc: DocKey, key: "title" | "description", value: string | undefined) {
      const current = page(doc);
      if (!current) return;
      const meta: Record<string, string | undefined> = { ...current.meta, [key]: value };
      if (value === undefined) delete meta[key];
      const next: PageContent = { ...current, meta: Object.keys(meta).length ? meta : undefined };
      if (!next.meta) delete next.meta;
      change({ ...state.content, [doc]: next }, `${doc}:meta:${key}`);
    },

    select(scope: Scope | null, options: { scroll?: boolean; field?: string } = {}) {
      const focus = scope && (options.scroll || options.field) ? { scope, field: options.field, scroll: Boolean(options.scroll), n: ++focusCount } : state.focus;
      if (!sameScope(scope, state.selected) || focus !== state.focus) emit({ selected: scope, focus });
    },

    addBlock(doc: DocKey, type: string, data: unknown, index = page(doc).blocks.length) {
      const block: BlockInstance = { id: newBlockId(), type, data: clone(data) as Record<string, unknown> };
      const blocks = page(doc).blocks.slice();
      blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block);
      change(withBlocks(doc, blocks));
      store.select(blockScope(doc, block.id), { scroll: true });
      return block.id;
    },

    /** Moves a block so that it ends up at `to` (index in the resulting list). */
    moveBlock(doc: DocKey, id: string, to: number) {
      const from = blockIndex(doc, id);
      const target = Math.max(0, Math.min(to, page(doc).blocks.length - 1));
      if (from < 0 || from === target) return;
      const blocks = page(doc).blocks.slice();
      const [block] = blocks.splice(from, 1);
      blocks.splice(target, 0, block);
      change(withBlocks(doc, blocks));
      store.select(blockScope(doc, id), { scroll: true });
    },

    duplicateBlock(doc: DocKey, id: string) {
      const index = blockIndex(doc, id);
      if (index < 0) return;
      const source = page(doc).blocks[index];
      return store.addBlock(doc, source.type, source.data, index + 1);
    },

    removeBlock(doc: DocKey, id: string) {
      if (blockIndex(doc, id) < 0) return;
      change(withBlocks(doc, page(doc).blocks.filter((b) => b.id !== id)));
    },

    undo() {
      const previous = past.pop();
      if (!previous) return;
      future.push(state.content);
      lastEdit = { key: "", at: 0 };
      emit({ content: previous, status: { kind: "idle" } });
    },

    redo() {
      const next = future.pop();
      if (!next) return;
      past.push(state.content);
      lastEdit = { key: "", at: 0 };
      emit({ content: next, status: { kind: "idle" } });
    },

    /** A new image for a field. Its alt text is cleared: it described the previous image. */
    setImage(scope: Scope, field: string, image: PendingUpload) {
      if (!uploads.has(image.src)) {
        uploads.set(image.src, { blob: image.blob, url: URL.createObjectURL(image.blob), sent: false });
        void saveUpload(UPLOADS, image.src, image.blob);
      }
      store.setField(scope, field, { src: image.src, alt: "" });
      store.select(scope, { field: `${field}.alt` });
    },

    /** Preview URL of an image that the current build has not optimized. */
    previewUrl(src: string) {
      return uploads.get(src)?.url ?? `/api/cms/image?src=${encodeURIComponent(src)}`;
    },

    /** New images referenced by the draft, to send with the next publish. */
    pendingUploads(): PendingUpload[] {
      return [...imageRefs(state.changed.map((key) => state.content[key]))].flatMap((src) => {
        const upload = uploads.get(src);
        return upload && !upload.sent ? [{ src, blob: upload.blob }] : [];
      });
    },

    /** A draft left in localStorage by a previous session, if it differs from the published site. */
    savedDraft(): SavedDraft | null {
      try {
        const raw = storage?.getItem(draftKey);
        if (!raw) return null;
        const draft = JSON.parse(raw) as SavedDraft;
        if (!draft?.content || typeof draft.content !== "object") return null;
        const keys = docKeys(draft.content).filter((key) => Object.hasOwn(state.base, key));
        return keys.some((key) => !same(draft.content[key], state.base[key])) ? draft : null;
      } catch {
        return null;
      }
    },

    /** Files of a saved draft that were published again since it was made. */
    outdated(draft: SavedDraft): DocKey[] {
      return docKeys(draft.content).filter((key) => draft.shas?.[key] !== state.shas[key]);
    },

    forgetDraft() {
      try {
        storage?.removeItem(draftKey);
      } catch {
        // ignore
      }
      void clearUploads(UPLOADS);
    },

    restore(draft: SavedDraft) {
      const next = { ...state.content };
      for (const key of docKeys(draft.content)) if (Object.hasOwn(next, key)) next[key] = clone(draft.content[key]);
      change(next);
    },

    discard() {
      change(state.base);
    },

    setStatus(status: PublishStatus) {
      emit({ status });
    },

    /** After a successful publish, the server's sanitized files become the new base. */
    published(docs: Partial<Record<DocKey, { content: unknown; sha: string }>>, sent: PendingUpload[], warnings: string[] = []) {
      for (const { src } of sent) {
        const upload = uploads.get(src);
        if (upload) upload.sent = true;
        void deleteUpload(UPLOADS, src);
      }
      const content = { ...state.content };
      const base = { ...state.base };
      const nextShas = { ...state.shas };
      for (const [key, doc] of Object.entries(docs) as [DocKey, { content: unknown; sha: string }][]) {
        content[key] = doc.content;
        base[key] = doc.content;
        nextShas[key] = doc.sha;
      }
      past = [];
      future = [];
      // Right away, not debounced: the page may reload at once (dev server, closed tab).
      clearTimeout(saveTimer);
      try {
        storage?.removeItem(draftKey);
      } catch {
        // ignore
      }
      emit({ content, base, shas: nextShas, status: { kind: "published", at: Date.now(), ...(warnings.length ? { notice: warnings.join(" ") } : {}) } });
    },
  };
  return store;
}

export type EditorStore = ReturnType<typeof createEditorStore>;
