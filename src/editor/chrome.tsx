import { useEffect } from "react";
import { parseDoc, type Scope } from "../blocks/Editable.tsx";
import type { CmsPageOptions } from "../config.ts";
import { MAX_PUBLISH_BYTES, MAX_UPLOADS_PER_PUBLISH } from "../uploads.ts";
import { issueLabel } from "./Panel.tsx";
import type { EditorState, EditorStore, Issue, PublishStatus, SavedDraft } from "./store.ts";

/** Pieces shared by the page editor and the data forms: publishing, banners, toolbar buttons. */

const formatTime = (ms: number) => new Date(ms).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
export const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/** The scope (block, list item or file) that holds an issue, and the field inside it. */
function issueTarget(issue: Issue): { scope: Scope; field: string } {
  const block = /^(blocks\.#[^.]+\.data)\.(.+)$/.exec(issue.path);
  if (block) return { scope: { doc: issue.doc, path: block[1] }, field: block[2] };
  // Data: the innermost list item ("cuvees.2" for "cuvees.2.price"), else the whole file.
  const item = /^(.*\.\d+)\.([^\d].*)$/.exec(issue.path);
  if (item) return { scope: { doc: issue.doc, path: item[1] }, field: item[2] };
  return { scope: { doc: issue.doc, path: "" }, field: issue.path };
}

export async function publish(store: EditorStore, csrf: string, pages: Record<string, CmsPageOptions>) {
  const state = store.getState();
  const { content, catalog, changed, shas } = state;
  const issues = catalog?.validate(content) ?? [];
  if (issues.length) {
    const [first] = issues;
    const { scope, field } = issueTarget(first);
    // A problem on another page: show that page.
    const { kind, id, locale } = parseDoc(first.doc);
    const url = kind === "page" ? (locale ? pages[id]?.urls?.[locale] : pages[id]?.url) : undefined;
    if (url && !url.includes("[")) store.navigate({ page: id, path: url, params: {}, ...(locale ? { locale } : {}) });
    store.select(scope, { scroll: true, field });
    return store.setStatus({
      kind: "error",
      message: `${plural(issues.length, "point")} à corriger avant de publier :`,
      details: issues.map((i) => ({ path: issueLabel(state, i), message: i.message })),
    });
  }

  const uploads = store.pendingUploads();
  const docs = JSON.stringify(changed.map((key) => ({ doc: key, sha: shas[key], content: content[key] })));
  const size = docs.length + uploads.reduce((n, u) => n + u.blob.size, 0);
  if (uploads.length > MAX_UPLOADS_PER_PUBLISH || size > MAX_PUBLISH_BYTES * 0.97) {
    return store.setStatus({
      kind: "error",
      message: "Trop de nouvelles images pour une seule publication : retirez-en quelques-unes, publiez, puis ajoutez les autres.",
    });
  }

  const form = new FormData();
  form.append("docs", docs);
  for (const upload of uploads) form.append(`image:${upload.src}`, upload.blob, upload.src.split("/").pop());

  store.setStatus({ kind: "publishing" });
  try {
    // No content-type header: the browser sets the multipart boundary.
    const res = await fetch("/api/cms/publish", { method: "POST", headers: { "x-csrf-token": csrf }, body: form });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return store.published(body.docs ?? {}, uploads, Array.isArray(body.warnings) ? body.warnings.filter((w: unknown) => typeof w === "string") : []);
    if (res.status === 401) {
      return store.setStatus({ kind: "error", message: "Session expirée : reconnectez-vous, votre brouillon est conservé sur cet appareil." });
    }
    store.setStatus({ kind: "error", message: body.error ?? "La publication a échoué.", details: body.details });
  } catch {
    store.setStatus({ kind: "error", message: "Réseau indisponible : réessayez, votre brouillon est conservé." });
  }
}

/** Warns before leaving with unpublished changes (the draft is also kept in localStorage). */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

export function statusText(state: EditorState, target: string | null) {
  const { status, dirty } = state;
  if (status.kind === "publishing") return "Publication…";
  if (status.kind === "published" && !dirty) {
    const done = target ? "Publié. Le site sera à jour dans une à deux minutes." : "Enregistré dans les fichiers du projet.";
    return status.notice ? `${done} ${status.notice}` : done;
  }
  return dirty ? "Modifications non publiées" : "À jour";
}

export function HistoryButtons({ store, history }: { store: EditorStore; history: EditorState["history"] }) {
  return (
    <span className="gcms-group">
      <button type="button" className="ghost" title="Annuler (Ctrl/Cmd + Z)" disabled={!history.undo} onClick={store.undo}>↶</button>
      <button type="button" className="ghost" title="Rétablir (Ctrl/Cmd + Maj + Z)" disabled={!history.redo} onClick={store.redo}>↷</button>
    </span>
  );
}

export function DiscardButton({ store, confirm, setConfirm }: { store: EditorStore; confirm: boolean; setConfirm: (v: boolean) => void }) {
  return confirm ? (
    <>
      <button type="button" className="danger" onClick={() => (store.discard(), setConfirm(false))}>Tout annuler ?</button>
      <button type="button" className="ghost" onClick={() => setConfirm(false)}>Non</button>
    </>
  ) : (
    <button type="button" className="ghost" onClick={() => setConfirm(true)}>Abandonner les modifications</button>
  );
}

export function DraftBanner({ store, draft, onClose }: { store: EditorStore; draft: SavedDraft; onClose: () => void }) {
  const outdated = store.outdated(draft).length > 0;
  return (
    <div className="gcms-banner" role="status">
      <p>
        Un brouillon non publié du {formatTime(draft.savedAt)} a été retrouvé.
        {outdated && " Le contenu a été publié depuis : le restaurer remplacera ces changements lors de la prochaine publication."}
      </p>
      <button type="button" onClick={() => (store.restore(draft), onClose())}>Restaurer</button>
      <button type="button" className="ghost" onClick={() => (store.forgetDraft(), onClose())}>Ignorer</button>
    </div>
  );
}

export function ErrorBanner({ store, status, loginNext }: { store: EditorStore; status: PublishStatus; loginNext: string }) {
  if (status.kind !== "error") return null;
  return (
    <div className="gcms-banner is-error" role="alert">
      <p>{status.message}</p>
      {status.details && (
        <ul>
          {status.details.map((d, i) => (
            <li key={i}>{d.path ? `${d.path} : ` : ""}{d.message}</li>
          ))}
        </ul>
      )}
      {status.message.startsWith("Session expirée") && <a href={`/auth/login?next=${encodeURIComponent(loginNext)}`}>Se reconnecter</a>}
      <button type="button" className="ghost" onClick={() => store.setStatus({ kind: "idle" })}>Fermer</button>
    </div>
  );
}
