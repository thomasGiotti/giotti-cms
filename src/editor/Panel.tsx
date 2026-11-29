import { useEffect, useRef, useState, type ReactNode } from "react";
import { docKey, getPath, parseDoc, type DocKey, type Scope } from "../blocks/Editable.tsx";
import type { PageContent } from "../blocks/define.ts";
import { isSafeHref, type ImageRef, type LinkValue } from "../blocks/fields.ts";
import { ImageError, pickImage, prepareImage } from "./images.ts";
import { describeBlock, describeScope, emptyItem, emptyValue, fieldTrail, type FieldInfo, type ItemInfo } from "./schema-info.ts";
import { blockIdOf, sameScope, type EditorState, type EditorStore, type Issue } from "./store.ts";

/**
 * Settings of the selected item, generated from its schema: a block, an item of a data list (a
 * wine…) or a whole data file. Without a selection: the current page, and the site's data files.
 */

export type Ctx = {
  store: EditorStore;
  scope: Scope;
  data: Record<string, unknown>;
  /** Published version of the same data, for permanent fields. */
  base: Record<string, unknown> | undefined;
  /** Structure may change here: unlocked site, or inside an editable list. */
  open: boolean;
  /** Problems of this scope, by field path. */
  issues: Map<string, string>;
  focus: EditorState["focus"];
  /** A file in another language: only texts change here, the rest follows the default language. */
  translated: boolean;
};

const LANGUAGE_NAMES: Record<string, string> = { en: "anglais", fr: "français", de: "allemand", es: "espagnol", it: "italien", nl: "néerlandais" };
/** "anglais" for "en". */
export const languageName = (locale: string) => LANGUAGE_NAMES[locale] ?? locale.toUpperCase();

/** Label of a file: "Accueil", "Les vins". */
export function docLabel(state: EditorState, doc: DocKey) {
  const { kind, id, locale } = parseDoc(doc);
  const label = (kind === "page" ? state.catalog?.pages[id]?.label : state.catalog?.data[id]?.label) ?? id;
  return locale ? `${label} (${languageName(locale)})` : label;
}

/** "Accueil › Galerie › Images 3 › texte alternatif", for error messages. */
export function issueLabel(state: EditorState, issue: Issue) {
  const parts = [docLabel(state, issue.doc)];
  const block = /^blocks\.#([^.]+)\.data\.?(.*)$/.exec(issue.path);
  if (issue.doc.startsWith("page:") && block) {
    const instance = (state.content[issue.doc] as PageContent | undefined)?.blocks.find((b) => b.id === block[1]);
    const type = instance && state.catalog?.blocks.find((t) => t.type === instance.type);
    if (type) parts.push(type.label, ...fieldTrail(describeBlock(type.schema), block[2]));
  } else if (issue.doc.startsWith("page:")) {
    parts.push(issue.path === "meta.title" ? "Titre" : issue.path === "meta.description" ? "Description" : issue.path);
  } else {
    const schema = state.catalog?.data[parseDoc(issue.doc).id]?.schema;
    if (schema) parts.push(...fieldTrail(describeBlock(schema), issue.path));
  }
  return parts.join(" › ");
}

/** Problems inside a scope, keyed by field path relative to it. */
export function scopeIssues(issues: Issue[], scope: Scope) {
  const prefix = scope.path ? `${scope.path}.` : "";
  return new Map(issues.filter((i) => i.doc === scope.doc && i.path.startsWith(prefix)).map((i) => [i.path.slice(prefix.length), i.message]));
}

function Remove({ onClick, label = "Retirer" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="gcms-link" onClick={onClick}>
      {label}
    </button>
  );
}

export function Problem({ message }: { message?: string }) {
  return message ? <small className="gcms-problem">{message}</small> : null;
}

function Hint({ text }: { text?: string }) {
  return text ? <small className="gcms-hint">{text}</small> : null;
}

/** Values at a path in the published data, at any list index: "cuvees.3.slug" → every cuvees.*.slug. */
function publishedValues(base: unknown, path: string): unknown[] {
  let values: unknown[] = [base];
  for (const key of path.split(".")) {
    values = values.flatMap((v) => {
      if (/^\d+$/.test(key)) return Array.isArray(v) ? v : [];
      return v && typeof v === "object" ? [(v as Record<string, unknown>)[key]] : [];
    });
  }
  return values;
}

function TextField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: Extract<FieldInfo, { kind: "text" }>; value: unknown }) {
  const set = (v: string) => ctx.store.setField(ctx.scope, path, v);
  // A published address stays as it is (links to it exist); a new item's address can be typed.
  const frozen = Boolean(info.permanent && typeof value === "string" && publishedValues(ctx.base, path).includes(value));
  // Same in every language (a phone number, an address segment): changed in the default language.
  const shared = ctx.translated && (info.permanent || info.translate === false);
  const props = {
    value: typeof value === "string" ? value : "",
    readOnly: frozen || shared,
    onChange: (e: { target: { value: string } }) => set(e.target.value),
  };
  return (
    <div className="gcms-field">
      <span className="gcms-field-head">
        <label htmlFor={`f-${path}`}>{info.label}</label>
        {info.optional && ctx.open && <Remove onClick={() => ctx.store.setField(ctx.scope, path, undefined)} />}
      </span>
      {(info.max ?? 0) > 160 ? <textarea id={`f-${path}`} rows={3} maxLength={info.max} {...props} /> : <input id={`f-${path}`} maxLength={info.max} {...props} />}
      <Hint text={shared ? "Identique dans toutes les langues : se modifie sur la version française." : frozen ? "Adresse publiée : elle ne change plus, pour ne pas casser les liens existants." : info.hint} />
      <Problem message={ctx.issues.get(path)} />
    </div>
  );
}

/** Typed as text so "12,5" (French decimal comma) and a half-typed "12," are accepted. */
function NumberField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: Extract<FieldInfo, { kind: "number" }>; value: unknown }) {
  const shown = typeof value === "number" ? String(value).replace(".", ",") : "";
  const [text, setText] = useState(shown);
  // Follow outside changes (undo, restore) without fighting the user's typing.
  useEffect(() => {
    if (parse(text) !== value) setText(shown);
  }, [shown]);

  function parse(raw: string): number | undefined {
    const normalized = raw.trim().replace(/\s/g, "").replace(",", ".");
    if (normalized === "") return undefined;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : NaN;
  }

  function change(raw: string) {
    setText(raw);
    const n = parse(raw);
    // An invalid number is kept as text so that validation reports it.
    ctx.store.setField(ctx.scope, path, n === undefined ? undefined : Number.isNaN(n) ? raw : n);
  }

  return (
    <div className="gcms-field">
      <span className="gcms-field-head">
        <label htmlFor={`f-${path}`}>{info.label}</label>
        {info.optional && ctx.open && <Remove onClick={() => ctx.store.setField(ctx.scope, path, undefined)} />}
      </span>
      <span className="gcms-number">
        <input id={`f-${path}`} inputMode="decimal" value={text} onChange={(e) => change(e.target.value)} />
        {info.unit && <span>{info.unit}</span>}
      </span>
      <Hint text={info.hint} />
      <Problem message={ctx.issues.get(path)} />
    </div>
  );
}

function BooleanField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: FieldInfo; value: unknown }) {
  return (
    <div className="gcms-field">
      <label className="gcms-check">
        <input type="checkbox" checked={value === true} onChange={(e) => ctx.store.setField(ctx.scope, path, e.target.checked)} />
        {info.label}
      </label>
      <Hint text={info.hint} />
      <Problem message={ctx.issues.get(path)} />
    </div>
  );
}

function ImageField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: FieldInfo; value: unknown }) {
  const image = (value ?? { src: "", alt: "" }) as ImageRef;
  const [busy, setBusy] = useState(false);
  const alt = useRef<HTMLInputElement>(null);
  const { store } = ctx;
  const focusAlt = ctx.focus && sameScope(ctx.focus.scope, ctx.scope) && ctx.focus.field === `${path}.alt` ? ctx.focus.n : 0;

  useEffect(() => {
    if (focusAlt) alt.current?.focus();
  }, [focusAlt]);

  async function choose() {
    const file = await pickImage(document);
    if (!file) return;
    setBusy(true);
    try {
      store.setImage(ctx.scope, path, await prepareImage(file, store.limits));
    } catch (error) {
      store.setStatus({ kind: "error", message: error instanceof ImageError ? error.message : "Impossible de préparer cette image." });
    } finally {
      setBusy(false);
    }
  }

  const thumb = image.src ? (store.pictures[image.src]?.src ?? store.previewUrl(image.src)) : undefined;
  return (
    <div className="gcms-field">
      <span className="gcms-field-head">
        <span>{info.label}</span>
        {info.optional && ctx.open && <Remove onClick={() => store.setField(ctx.scope, path, undefined)} />}
      </span>
      <div className="gcms-image">
        {thumb ? <img src={thumb} alt="" /> : <span className="gcms-image-empty">Aucune image</span>}
        {ctx.translated ? (
          <small className="gcms-hint">L'image se change sur la version française.</small>
        ) : (
          <button type="button" onClick={choose} disabled={busy}>
            {busy ? "Préparation…" : image.src ? "Remplacer…" : "Choisir…"}
          </button>
        )}
      </div>
      {!image.src && <Problem message="Choisissez une image" />}
      <label htmlFor={`f-${path}.alt`}>Texte alternatif (obligatoire)</label>
      <input
        id={`f-${path}.alt`}
        ref={alt}
        value={image.alt}
        maxLength={300}
        placeholder="Décrivez l'image pour les personnes qui ne la voient pas"
        onChange={(e) => store.setField(ctx.scope, `${path}.alt`, e.target.value)}
      />
      <Problem message={ctx.issues.get(`${path}.alt`)} />
    </div>
  );
}

function LinkField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: FieldInfo; value: unknown }) {
  const link = value as LinkValue;
  const set = (patch: Partial<LinkValue>) => ctx.store.setField(ctx.scope, path, { ...link, ...patch });
  return (
    <div className="gcms-field">
      <span className="gcms-field-head">
        <span>{info.label}</span>
        {info.optional && ctx.open && <Remove onClick={() => ctx.store.setField(ctx.scope, path, undefined)} />}
      </span>
      <label htmlFor={`f-${path}.label`}>Texte du lien</label>
      <input id={`f-${path}.label`} value={link.label} maxLength={120} onChange={(e) => set({ label: e.target.value })} />
      {ctx.open && (
        <>
          <label htmlFor={`f-${path}.href`}>Adresse</label>
          <input id={`f-${path}.href`} value={link.href} placeholder="/vins ou https://…" onChange={(e) => set({ href: e.target.value.trim() })} />
          <Problem message={isSafeHref(link.href) ? ctx.issues.get(`${path}.href`) : "Adresse non autorisée : /page, #ancre, https://, mailto: ou tel:"} />
        </>
      )}
    </div>
  );
}

function ListField({ ctx, path, info, value }: { ctx: Ctx; path: string; info: Extract<FieldInfo, { kind: "list" }>; value: unknown }) {
  const items = Array.isArray(value) ? value : [];
  const set = (next: unknown[]) => ctx.store.setField(ctx.scope, path, next);
  const move = (from: number, to: number) => {
    const next = items.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    set(next);
  };
  const full = info.max !== undefined && items.length >= info.max;
  // Items of an editable list belong to the client: everything inside them may change.
  const canEdit = !ctx.translated && (ctx.open || info.editable);
  const inner: Ctx = canEdit && !ctx.open ? { ...ctx, open: true } : ctx;
  const stop = (action: () => void) => (e: { preventDefault: () => void }) => (e.preventDefault(), action());
  // Nothing to edit in an empty list that cannot grow.
  if (!canEdit && !items.length) return null;
  // Translating: only items holding texts are worth showing.
  if (ctx.translated && !hasTexts(info.item)) return null;

  return (
    <fieldset className="gcms-list">
      <legend>
        {info.label} ({items.length})
      </legend>
      {items.map((item, i) => (
        <details key={i} className="gcms-item">
          <summary>
            <span>{itemTitle(info.item, item, i)}</span>
            {canEdit && (
              <span className="gcms-item-actions">
                <button type="button" title="Monter" disabled={i === 0} onClick={stop(() => move(i, i - 1))}>↑</button>
                <button type="button" title="Descendre" disabled={i === items.length - 1} onClick={stop(() => move(i, i + 1))}>↓</button>
                <button type="button" title="Supprimer" onClick={stop(() => set(items.filter((_, j) => j !== i)))}>×</button>
              </span>
            )}
          </summary>
          {info.item.kind === "object" ? (
            <Fields ctx={inner} prefix={`${path}.${i}.`} fields={info.item.fields} />
          ) : (
            <Field ctx={inner} path={`${path}.${i}`} info={{ ...info.item.field, optional: false }} />
          )}
        </details>
      ))}
      {canEdit && (
        <button type="button" disabled={full} onClick={() => set([...items, emptyItem(info.item)])}>
          + Ajouter
        </button>
      )}
      <Problem message={ctx.issues.get(path)} />
    </fieldset>
  );
}

/** Whether a list item holds anything translatable (texts, alt texts, link labels). */
function hasTexts(item: ItemInfo): boolean {
  const translatable = (f: FieldInfo): boolean =>
    f.kind === "text" ? !f.permanent && f.translate !== false : f.kind === "richtext" || f.kind === "image" || f.kind === "link" ? true : f.kind === "group" ? f.fields.some(([, g]) => translatable(g)) : f.kind === "list" ? hasTexts(f.item) : false;
  return item.kind === "field" ? translatable(item.field) : item.fields.some(([, f]) => translatable(f));
}

function itemTitle(item: ItemInfo, value: unknown, i: number) {
  const n = `${i + 1}.`;
  if (item.kind === "field") return `${n} ${item.field.label}`;
  for (const [key, info] of item.fields) {
    const v = (value as Record<string, unknown>)?.[key];
    if (info.kind === "text" && typeof v === "string" && v.trim()) return `${n} ${v}`;
  }
  return `${n} ${item.fields[0]?.[1].label ?? "Élément"}`;
}

function Field({ ctx, path, info }: { ctx: Ctx; path: string; info: FieldInfo }) {
  const value = getPath(ctx.data, path);
  if (value === undefined && info.optional) {
    if (!ctx.open) return null;
    return (
      <button type="button" className="gcms-add" onClick={() => ctx.store.setField(ctx.scope, path, emptyValue(info))}>
        + {info.label}
      </button>
    );
  }
  switch (info.kind) {
    case "text":
      return <TextField ctx={ctx} path={path} info={info} value={value} />;
    case "image":
      return <ImageField ctx={ctx} path={path} info={info} value={value} />;
    case "link":
      return <LinkField ctx={ctx} path={path} info={info} value={value} />;
    case "list":
      return <ListField ctx={ctx} path={path} info={info} value={value} />;
    case "number":
      // Prices and quantities are the same in every language.
      return ctx.translated ? null : <NumberField ctx={ctx} path={path} info={info} value={value} />;
    case "boolean":
      return ctx.translated ? null : <BooleanField ctx={ctx} path={path} info={info} value={value} />;
    case "group":
      return (
        <fieldset className="gcms-fieldgroup">
          <legend>{info.label}</legend>
          {info.optional && ctx.open && <Remove onClick={() => ctx.store.setField(ctx.scope, path, undefined)} />}
          <Fields ctx={ctx} prefix={`${path}.`} fields={info.fields} />
        </fieldset>
      );
    case "select":
      // Layout settings: part of the structure.
      if (!ctx.open) return null;
      return (
        <div className="gcms-field">
          <label htmlFor={`f-${path}`}>{info.label}</label>
          <select id={`f-${path}`} value={String(value ?? info.options[0]?.value)} onChange={(e) => ctx.store.setField(ctx.scope, path, e.target.value)}>
            {info.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      );
    case "richtext":
      return (
        <div className="gcms-field">
          <span className="gcms-field-head">
            <span>{info.label}</span>
            {info.optional && ctx.open && <Remove onClick={() => ctx.store.setField(ctx.scope, path, undefined)} />}
          </span>
          <p className="gcms-hint">Se modifie directement sur la page (sélectionnez du texte pour le gras, l'italique ou un lien).</p>
          <Problem message={ctx.issues.get(path)} />
        </div>
      );
  }
}

export function Fields({ ctx, prefix, fields }: { ctx: Ctx; prefix: string; fields: [string, FieldInfo][] }) {
  return (
    <>
      {fields.map(([key, info]) => (
        <Field key={key} ctx={ctx} path={`${prefix}${key}`} info={info} />
      ))}
    </>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="gcms-panel">
      <header>
        <h2>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

function PageSettings({ store, state, issues, doc }: { store: EditorStore; state: EditorState; issues: Issue[]; doc: DocKey }) {
  const meta = (state.content[doc] as PageContent | undefined)?.meta ?? {};
  // One file for many pages (a page per wine): their titles come from each item.
  if (state.catalog?.pages[parseDoc(doc).id]?.url?.includes("[")) {
    return (
      <Section title={`Page « ${docLabel(state, doc)} »`}>
        <p className="gcms-hint">Les textes de cette page sont communs à toutes les fiches. Cliquez sur un texte ou une image pour le modifier.</p>
      </Section>
    );
  }
  const problem = (field: string) => issues.find((i) => i.doc === doc && i.path === field)?.message;
  return (
    <Section title={`Page « ${docLabel(state, doc)} »`}>
      <p className="gcms-hint">Cliquez sur un texte ou une image de la page pour le modifier.</p>
      <div className="gcms-field">
        <label htmlFor="f-meta-title">Titre (onglet du navigateur, Google)</label>
        <input id="f-meta-title" value={meta.title ?? ""} maxLength={120} onChange={(e) => store.setMeta(doc, "title", e.target.value || undefined)} />
        <Problem message={problem("meta.title")} />
      </div>
      <div className="gcms-field">
        <label htmlFor="f-meta-description">Description (Google, partages)</label>
        <textarea id="f-meta-description" rows={4} value={meta.description ?? ""} maxLength={320} onChange={(e) => store.setMeta(doc, "description", e.target.value || undefined)} />
        <Problem message={problem("meta.description")} />
      </div>
    </Section>
  );
}

/** Data files that have no visible place to click, or to see them as a whole. */
function SiteData({ store, state, issues, locale }: { store: EditorStore; state: EditorState; issues: Issue[]; locale?: string }) {
  const data = Object.entries(state.catalog?.data ?? {}).filter(([, entry]) => !entry.hidden);
  if (!data.length) return null;
  return (
    <Section title="Informations du site">
      <p className="gcms-hint">Elles apparaissent sur plusieurs pages : les modifier ici les met à jour partout.</p>
      <ul className="gcms-datalist">
        {data.map(([id, entry]) => (
          <li key={id}>
            <button type="button" onClick={() => store.select({ doc: docKey("data", id, locale), path: "" })}>
              <strong>{entry.label}</strong>
              {entry.description && <small>{entry.description}</small>}
              {issues.some((i) => i.doc === docKey("data", id, locale)) && <span className="gcms-dot" title="À corriger avant de publier" />}
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ctxFor(store: EditorStore, state: EditorState, issues: Issue[], scope: Scope, open: boolean): Ctx {
  const translated = Boolean(parseDoc(scope.doc).locale);
  return {
    store,
    scope,
    translated,
    data: (getPath(state.content[scope.doc], scope.path) ?? {}) as Record<string, unknown>,
    base: getPath(state.base[scope.doc], scope.path) as Record<string, unknown> | undefined,
    open: open && !translated,
    issues: scopeIssues(issues, scope),
    focus: state.focus,
  };
}

const back = (store: EditorStore) => (
  <button type="button" className="gcms-link" onClick={() => store.select(null)}>
    ← Réglages de la page
  </button>
);

function BlockSettings({ store, state, issues, scope, id }: { store: EditorStore; state: EditorState; issues: Issue[]; scope: Scope; id: string }) {
  const blocks = (state.content[scope.doc] as PageContent).blocks;
  const index = blocks.findIndex((b) => b.id === id);
  const type = state.catalog?.blocks.find((t) => t.type === blocks[index]?.type);
  if (index < 0 || !type) return null;
  const actions = store.structure === "editable" && !parseDoc(scope.doc).locale && (
    <span className="gcms-panel-actions">
      <button type="button" title="Monter" disabled={index === 0} onClick={() => store.moveBlock(scope.doc, id, index - 1)}>↑</button>
      <button type="button" title="Descendre" disabled={index === blocks.length - 1} onClick={() => store.moveBlock(scope.doc, id, index + 1)}>↓</button>
      <button type="button" title="Dupliquer" onClick={() => store.duplicateBlock(scope.doc, id)}>Dupliquer</button>
      <button type="button" className="danger" title="Supprimer le bloc (annulable avec Ctrl/Cmd + Z)" onClick={() => store.removeBlock(scope.doc, id)}>
        Supprimer
      </button>
    </span>
  );
  return (
    <Section title={type.label} actions={actions}>
      <Fields ctx={ctxFor(store, state, issues, scope, store.structure === "editable")} prefix="" fields={describeBlock(type.schema)} />
      {back(store)}
    </Section>
  );
}

function DataSettings({ store, state, issues, scope }: { store: EditorStore; state: EditorState; issues: Issue[]; scope: Scope }) {
  const definition = state.catalog?.data[parseDoc(scope.doc).id];
  const info = definition && describeScope(definition.schema, scope.path);
  if (!definition || !info) return null;
  const { item } = info;
  // An item of an editable list belongs to the client: it may be moved or removed.
  const open = !parseDoc(scope.doc).locale && (store.structure === "editable" || Boolean(item?.list.editable));
  const items = item ? ((getPath(state.content[scope.doc], item.listPath) as unknown[]) ?? []) : [];
  const setList = (next: unknown[]) => store.setField({ doc: scope.doc, path: "" }, item!.listPath, next);
  const moveTo = (to: number) => {
    const next = items.slice();
    const [moved] = next.splice(item!.index, 1);
    next.splice(to, 0, moved);
    setList(next);
    store.select({ doc: scope.doc, path: `${item!.listPath}.${to}` });
  };
  const actions = item && open && (
    <span className="gcms-panel-actions">
      <button type="button" title="Monter" disabled={item.index === 0} onClick={() => moveTo(item.index - 1)}>↑</button>
      <button type="button" title="Descendre" disabled={item.index === items.length - 1} onClick={() => moveTo(item.index + 1)}>↓</button>
      <button
        type="button"
        className="danger"
        title="Supprimer (annulable avec Ctrl/Cmd + Z)"
        onClick={() => (setList(items.filter((_, i) => i !== item.index)), store.select(null))}
      >
        Supprimer
      </button>
    </span>
  );
  // An item is named after its first text ("Cuvées › Carpe Diem"), not its position.
  const name = item && info.fields.map(([key, f]) => (f.kind === "text" ? (getPath(state.content[scope.doc], `${scope.path}.${key}`) as string) : "")).find(Boolean);
  const trail = name ? [...info.trail.slice(0, -1), name] : info.trail;
  const title = [definition.label, ...trail].join(" › ");
  return (
    <Section title={title} actions={actions}>
      {!item && definition.description && <p className="gcms-hint">{definition.description}</p>}
      <Fields ctx={ctxFor(store, state, issues, scope, open)} prefix="" fields={info.fields} />
      {back(store)}
    </Section>
  );
}

export function Panel({ store, state, issues, page }: { store: EditorStore; state: EditorState; issues: Issue[]; page: DocKey | null }) {
  const scope = state.selected;
  const id = blockIdOf(scope);
  if (scope && id && Object.hasOwn(state.content, scope.doc)) return <BlockSettings store={store} state={state} issues={issues} scope={scope} id={id} />;
  if (scope?.doc.startsWith("data:")) return <DataSettings store={store} state={state} issues={issues} scope={scope} />;
  const locale = page ? parseDoc(page).locale : undefined;
  return (
    <>
      {locale && (
        <Section title={`Version ${languageName(locale)}`}>
          <p className="gcms-hint">
            Ici, seuls les textes se traduisent. Les images, les prix, les disponibilités et l'ordre des éléments se modifient sur la version française et
            s'appliquent aux deux langues. Un texte laissé tel quel reste affiché en français.
          </p>
        </Section>
      )}
      {page && <PageSettings store={store} state={state} issues={issues} doc={page} />}
      <SiteData store={store} state={state} issues={issues} locale={locale} />
    </>
  );
}

