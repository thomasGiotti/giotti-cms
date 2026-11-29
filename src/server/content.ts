import { z } from "astro/zod";
import type { ResolvedCmsConfig } from "../config.ts";
import { pageSchema, type BlockRegistry, type PageContent } from "../blocks/define.ts";
import { imageRefs } from "../blocks/images.ts";
import { HttpError } from "./http.ts";
import { assertAllowedPath, getData, getPage, PathError } from "./paths.ts";
import type { DataRegistry } from "../data/define.ts";
import { ConflictError, gitBlobSha, type ContentStore, type FileChange } from "./store.ts";
import { dataStructureChanges, pageStructureChanges, type StructureIssue } from "./structure.ts";
import { checkUpload, type RawUpload } from "./uploads.ts";
import { MAX_UPLOADS_PER_PUBLISH } from "../uploads.ts";
import { parseDoc } from "../blocks/scope.ts";
import { changedPageTexts, changedTexts, localeFile, localize, localizePage, pageTranslatable, translatable } from "../i18n.ts";
import { applyTranslations, TranslateError, type Translator } from "./translate.ts";

const MAX_FILE_BYTES = 512 * 1024;

export const publishSchema = z.strictObject({
  page: z.string().max(64),
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  content: z.unknown(),
});

function pageOr404(config: ResolvedCmsConfig, pageId: unknown) {
  try {
    return getPage(config, pageId);
  } catch (error) {
    if (error instanceof PathError) throw new HttpError(404, "Page inconnue");
    throw error;
  }
}

export async function readPage(store: ContentStore, config: ResolvedCmsConfig, pageId: unknown) {
  const page = pageOr404(config, pageId);
  const file = await store.read(page.file);
  if (!file) throw new HttpError(404, "Contenu introuvable");
  return { page, content: JSON.parse(file.content) as unknown, sha: file.sha };
}

export function issuesOf(error: z.ZodError) {
  return error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

type PublishOptions = {
  store: ContentStore;
  config: ResolvedCmsConfig;
  /** Images already available: in this build, or published earlier and not built yet. */
  imageExists: (src: string) => boolean | Promise<boolean>;
  user: string;
  /**
   * Automatic translation (DeepL): the default-language texts changed by this publish are
   * translated into every other language and published with them. Absent: no translation.
   */
  translate?: Translator;
};

type Document = {
  /** "page:<id>" or "data:<id>": what the client asked to publish. */
  key: string;
  label: string;
  file: string;
  schema: z.ZodType;
  sha: string;
  content: unknown;
  /** Structure changes between the published version and the draft (both schema-parsed). */
  structure: (before: unknown, after: unknown) => StructureIssue[];
  /**
   * A file in another language: the draft is the whole content in that language; only its texts
   * are written (to `file`), laid over `of`, the default-language document.
   */
  translation?: { locale: string; of: Document; texts: (value: unknown, base: unknown) => unknown; overlay: (base: unknown, texts: unknown) => unknown };
};

/** Locked structure: the draft is compared with the version it was made from. */
async function assertStructureKept(doc: Document, content: unknown, store: ContentStore, labelled: boolean) {
  const current = await store.read(doc.file);
  if (!current) throw new HttpError(404, "Contenu introuvable");
  // Edited from an older version: a conflict, whatever the changes are.
  if (current.sha !== doc.sha) throw new ConflictError();
  const base = doc.schema.safeParse(JSON.parse(current.content));
  if (!base.success) throw new HttpError(409, "Le fichier publié est invalide : contactez le développeur");
  const issues = doc.structure(base.data, content);
  if (issues.length) {
    // Several files at once: say which one each problem belongs to.
    const details = issues.slice(0, 20).map((i) => (labelled ? { ...i, path: `${doc.label} › ${i.path}` } : i));
    throw new HttpError(422, "Modification non autorisée : la structure du site est verrouillée", details);
  }
}

/**
 * Commits several JSON files and their new images as one commit. Drafts come from the browser
 * and are treated as untrusted: each is re-validated (and sanitized) with its schema, files come
 * from server-side config, and image paths are derived from the image bytes.
 */
async function publishDocuments(input: Document[], options: PublishOptions & { registry?: BlockRegistry }, files: RawUpload[]) {
  const { store, config, imageExists, user } = options;
  if (files.length > MAX_UPLOADS_PER_PUBLISH) throw new HttpError(413, `${MAX_UPLOADS_PER_PUBLISH} nouvelles images au plus par publication`);
  const docs = [...input];
  /** Problems that do not stop the publish (the automatic translation failed). */
  const warnings: string[] = [];

  /** `kept`: nothing to write, the published file (or its absence, sha "") stays as it is. */
  const written: { doc: Document; content: unknown; json: string; kept?: { sha: string } }[] = [];
  const invalid = (doc: Document, error: z.ZodError) => {
    const issues = issuesOf(error);
    return new HttpError(422, "Contenu invalide", docs.length > 1 ? issues.map((i) => ({ ...i, path: `${doc.label} › ${i.path}` })) : issues);
  };
  // Default-language files first: a translation is laid over the version published with it.
  for (const doc of docs.filter((d) => !d.translation)) {
    const checked = doc.schema.safeParse(doc.content);
    if (!checked.success) throw invalid(doc, checked.error);
    if (config.structure === "locked") await assertStructureKept(doc, checked.data, store, docs.length > 1);
    const json = `${JSON.stringify(checked.data, null, 2)}\n`;
    if (Buffer.byteLength(json) > MAX_FILE_BYTES) throw new HttpError(413, "Contenu trop volumineux");
    written.push({ doc, content: checked.data, json });
  }

  if (options.translate) await translateChanges(docs, written, options, warnings);

  for (const doc of docs.filter((d) => d.translation)) {
    const checked = doc.schema.safeParse(doc.content);
    if (!checked.success) throw invalid(doc, checked.error);
    if (doc.translation) {
      const { of } = doc.translation;
      const ofWritten = written.find((w) => w.doc.key === of.key);
      const ofFile = ofWritten ? null : await store.read(of.file);
      if (!ofWritten && !ofFile) throw new HttpError(404, "Contenu introuvable");
      const parsedBase = ofWritten ? { success: true as const, data: ofWritten.content } : of.schema.safeParse(JSON.parse(ofFile!.content));
      if (!parsedBase.success) throw new HttpError(409, "Le fichier publié est invalide : contactez le développeur");
      const base = parsedBase.data;
      // Only texts that differ from the default language are kept: the others are not translated yet.
      const texts = doc.translation.texts(checked.data, base) ?? {};
      const result = doc.schema.safeParse(doc.translation.overlay(base, texts));
      if (!result.success) throw invalid(doc, result.error);
      const json = `${JSON.stringify(texts, null, 2)}\n`;
      if (Buffer.byteLength(json) > MAX_FILE_BYTES) throw new HttpError(413, "Contenu trop volumineux");
      const current = await store.read(doc.file);
      if ((current?.sha ?? "") !== doc.sha) throw new ConflictError();
      const nothingNew = current ? current.content === json : isEmptyTranslation(texts);
      written.push({ doc, content: result.data, json, ...(nothingNew ? { kept: { sha: current?.sha ?? "" } } : {}) });
    }
  }

  const uploads = new Map<string, Uint8Array>();
  for (const file of files) {
    const upload = await checkUpload(file, config);
    uploads.set(upload.path, upload.bytes);
  }

  // Translations hold no images: theirs are the default language's.
  const refs = imageRefs(written.filter((w) => !w.doc.translation).map((w) => w.content));
  const missing: string[] = [];
  for (const src of refs) if (!uploads.has(src) && !(await imageExists(src))) missing.push(src);
  if (missing.length) throw new HttpError(422, "Image introuvable", missing.map((path) => ({ path, message: "Image introuvable" })));

  const changes: FileChange[] = written
    .filter((w) => !w.kept)
    .map(({ doc, json }) => ({ path: assertAllowedPath(doc.file, config), content: json, expectedSha: doc.sha || null }));
  const fileCount = changes.length;
  for (const [path, bytes] of uploads) {
    // Unused uploads are dropped; names are content-addressed, so an existing file is identical.
    if (refs.has(path) && !(await store.read(path))) changes.push({ path, content: bytes, expectedSha: null });
  }
  const images = changes.length - fileCount;
  const withImages = images ? ` et ${images} image${images > 1 ? "s" : ""}` : "";
  const [first] = docs;
  const what =
    docs.length > 1
      ? `mise à jour de ${docs.map((d) => `« ${d.label} »`).join(", ")}`
      : first.key.startsWith("page:")
        ? `publication de la page « ${first.label} »`
        : `mise à jour « ${first.label} »`;
  // Nothing new to write (a translation identical to what is published): no empty commit.
  const { commit } = changes.length ? await store.commit(changes, `cms: ${what}${withImages} (par ${user})`) : { commit: "" };
  return {
    commit,
    docs: Object.fromEntries(written.map(({ doc, content, json, kept }) => [doc.key, { content, sha: kept ? kept.sha : gitBlobSha(json) }])),
    ...(warnings.length ? { warnings } : {}),
  };
}

function pageDocument(options: PublishOptions & { registry: BlockRegistry }, id: unknown, sha: string, content: unknown): Document {
  const page = pageOr404(options.config, id);
  return {
    key: `page:${page.id}`,
    label: page.label,
    file: page.file,
    schema: pageSchema(options.registry),
    sha,
    content,
    structure: (before, after) => pageStructureChanges(options.registry, before as PageContent, after as PageContent),
  };
}

function dataDocument(options: PublishOptions & { data: DataRegistry }, id: unknown, sha: string, content: unknown): Document {
  const entry = dataOr404(options.config, options.data, id);
  return {
    key: `data:${entry.id}`,
    label: entry.label,
    file: entry.file,
    schema: entry.schema,
    sha,
    content,
    structure: (before, after) => dataStructureChanges(entry.schema, before, after),
  };
}

const parseJson = (content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
};

/**
 * Automatic translation: for each default-language file of this publish and each other language,
 * the texts that changed are translated and set on that language's version, which then goes
 * through the same checks and writing as a hand-made translation. A failure only adds a warning:
 * the default language is published anyway, and the translation keeps its previous texts.
 */
async function translateChanges(
  docs: Document[],
  written: { doc: Document; content: unknown }[],
  options: PublishOptions & { registry?: BlockRegistry },
  warnings: string[],
) {
  const { store, config, translate } = options;
  const locales = config.locales.all.filter((l) => l !== config.locales.default);
  for (const { doc, content: after } of written.filter((w) => !w.doc.translation)) {
    const isPage = doc.key.startsWith("page:");
    if (isPage && !options.registry) continue;
    const publishedFile = await store.read(doc.file);
    const parsedBefore = publishedFile ? doc.schema.safeParse(parseJson(publishedFile.content)) : undefined;
    const before = parsedBefore?.success ? parsedBefore.data : undefined;
    for (const locale of locales) {
      const key = `${doc.key}@${locale}`;
      const given = docs.find((d) => d.key === key);
      const file = await store.read(localeFile(doc.file, locale, config.locales));
      const texts = file ? parseJson(file.content) : undefined;
      const lay = (base: unknown) =>
        base === undefined ? undefined : isPage ? localizePage(options.registry!, base as PageContent, texts) : localize(doc.schema, base, texts);
      const draftBefore = lay(before);
      const draft = given?.content;
      const changes = isPage
        ? changedPageTexts(options.registry!, { after: after as PageContent, before: before as PageContent | undefined, draft: draft as PageContent | undefined, draftBefore: draftBefore as PageContent | undefined })
        : changedTexts(doc.schema, { after, before, draft, draftBefore });
      if (!changes.length) continue;
      try {
        const translated = await applyTranslations(draft ?? lay(after), changes, locale, translate!);
        if (given) given.content = translated;
        else docs.push(translationDocument({ ...options, registry: options.registry ?? {} }, doc, locale, file?.sha ?? "", translated));
      } catch (error) {
        if (!(error instanceof TranslateError) && !(error instanceof Error && /fetch|abort|timeout|network/i.test(error.message + error.name))) throw error;
        console.error(`[giotti-cms] traduction automatique (${locale}) impossible :`, error instanceof Error ? error.message : error);
        const reason = error instanceof TranslateError ? error.message : "service injoignable";
        const message = `Traduction automatique impossible (${reason}) : la version ${locale.toUpperCase()} garde ses textes précédents.`;
        if (!warnings.includes(message)) warnings.push(message);
      }
    }
  }
}

/** No translated text at all ({}, or a page whose blocks list is empty). */
function isEmptyTranslation(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.every(isEmptyTranslation);
  if (typeof value === "object") return Object.values(value).every(isEmptyTranslation);
  return false;
}

/** The same document in another language: its texts go to src/content/<locale>/… (see src/i18n.ts). */
function translationDocument(options: PublishOptions & { registry: BlockRegistry }, of: Document, locale: string, sha: string, content: unknown): Document {
  const { config, registry } = options;
  if (!config.locales.all.includes(locale) || locale === config.locales.default) throw new HttpError(404, "Langue inconnue");
  const isPage = of.key.startsWith("page:");
  return {
    ...of,
    key: `${of.key}@${locale}`,
    label: `${of.label} (${locale})`,
    file: localeFile(of.file, locale, config.locales),
    sha,
    content,
    structure: () => [],
    translation: {
      locale,
      of,
      texts: (value, base) => (isPage ? pageTranslatable(registry, value as PageContent, base as PageContent) : translatable(of.schema, value, base)),
      overlay: (base, texts) => (isPage ? localizePage(registry, base as PageContent, texts) : localize(of.schema, base, texts)),
    },
  };
}

/** Publishes one page, with its new images, as one commit. */
export async function publishPage(input: unknown, options: PublishOptions & { registry: BlockRegistry }, files: RawUpload[] = []) {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Requête invalide");
  const doc = pageDocument(options, parsed.data.page, parsed.data.sha, parsed.data.content);
  const result = await publishDocuments([doc], options, files);
  const { sha, content } = result.docs[doc.key];
  return { commit: result.commit, sha, content: content as PageContent };
}

export const publishDataSchema = z.strictObject({
  data: z.string().max(64),
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  content: z.unknown(),
});

function dataOr404(config: ResolvedCmsConfig, registry: DataRegistry, id: unknown) {
  try {
    return getData(config, registry, id);
  } catch (error) {
    if (error instanceof PathError) throw new HttpError(404, "Données inconnues");
    throw error;
  }
}

export async function readData(store: ContentStore, config: ResolvedCmsConfig, registry: DataRegistry, id: unknown) {
  const entry = dataOr404(config, registry, id);
  const file = await store.read(entry.file);
  if (!file) throw new HttpError(404, "Contenu introuvable");
  return { entry, content: JSON.parse(file.content) as unknown, sha: file.sha };
}

/** Publishes one data file (contact details, prices…), with its new images, as one commit. */
export async function publishData(input: unknown, options: PublishOptions & { data: DataRegistry }, files: RawUpload[] = []) {
  const parsed = publishDataSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Requête invalide");
  const doc = dataDocument(options, parsed.data.data, parsed.data.sha, parsed.data.content);
  const result = await publishDocuments([doc], options, files);
  const { sha, content } = result.docs[doc.key];
  return { commit: result.commit, sha, content };
}

export const publishSiteSchema = z.strictObject({
  docs: z
    // A translation not written yet has no sha.
    .array(z.strictObject({ doc: z.string().max(80), sha: z.string().regex(/^(?:[a-f0-9]{40})?$/), content: z.unknown() }))
    .min(1)
    .max(40),
});

/** Publishes every changed file of the editor's draft (pages and data) as one commit. */
export async function publishSite(
  input: unknown,
  options: PublishOptions & { registry: BlockRegistry; data: DataRegistry },
  files: RawUpload[] = [],
) {
  const parsed = publishSiteSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Requête invalide");
  const keys = parsed.data.docs.map((d) => d.doc);
  if (new Set(keys).size !== keys.length) throw new HttpError(400, "Requête invalide");
  const docs = parsed.data.docs.map(({ doc, sha, content }) => {
    if (!/^(?:page|data):/.test(doc)) throw new HttpError(404, "Contenu inconnu");
    const { kind, id, locale } = parseDoc(doc);
    if (!locale && !sha) throw new HttpError(400, "Requête invalide");
    const document = kind === "page" ? pageDocument(options, id, sha, content) : dataDocument(options, id, sha, content);
    return locale ? translationDocument(options, document, locale, sha, content) : document;
  });
  return publishDocuments(docs, options, files);
}
