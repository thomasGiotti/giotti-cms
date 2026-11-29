import { useMemo, useState, useSyncExternalStore } from "react";
import { docKey, type DocKey, type Route } from "../blocks/Editable.tsx";
import type { LocaleConfig } from "../i18n.ts";
import type { PictureData } from "../blocks/Picture.tsx";
import type { CmsPageOptions } from "../config.ts";
import { DiscardButton, DraftBanner, ErrorBanner, HistoryButtons, plural, publish, statusText, useLeaveWarning } from "./chrome.tsx";
import type { UploadLimits } from "./images.ts";
import { Outline } from "./Outline.tsx";
import { docLabel, languageName, Panel } from "./Panel.tsx";
import { listRoutes, routeIn } from "./routes.ts";
import { createEditorStore, type EditorStore } from "./store.ts";
import { useUndoKeys } from "./undo-keys.ts";
import "./shell.css";

/** Editor shell: toolbar, the canvas iframe and the side panel. Owns the draft and talks to the publish API. */

export type ShellData = {
  docs: Record<DocKey, { content: unknown; sha: string }>;
  pages: Record<string, CmsPageOptions>;
  route: Route;
  pictures: Record<string, PictureData>;
  csrf: string;
  /** "owner/repo (branch)" when publishing to GitHub, null in local mode. */
  target: string | null;
  limits: UploadLimits;
  structure: "locked" | "editable";
  /** Languages of the site (option `locales`). */
  locales: LocaleConfig;
};

const DEVICES = [
  { id: "desktop", label: "Ordinateur" },
  { id: "tablet", label: "Tablette" },
  { id: "mobile", label: "Mobile" },
] as const;
type Device = (typeof DEVICES)[number]["id"];

function Shell({ store, data }: { store: EditorStore; data: ShellData }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [draft, setDraft] = useState(() => store.savedDraft());
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  const { status, dirty, history, catalog, route, changed } = state;
  const issues = useMemo(() => catalog?.validate(state.content) ?? [], [catalog, state.content]);
  const routes = useMemo(() => listRoutes(data.pages, state.content, route.locale, data.locales), [data.pages, state.content, route.locale, data.locales]);
  const page: DocKey | null = route.page ? docKey("page", route.page, route.locale) : null;
  const language = route.locale ?? data.locales.default;

  useUndoKeys(document, store);
  useLeaveWarning(dirty);

  const pending = changed.map((key) => docLabel(state, key)).join(", ");
  return (
    <div className="gcms-shell">
      <header className="gcms-toolbar">
        <a href="/admin" className="gcms-back">← Admin</a>
        <label className="gcms-pagepick">
          <span className="gcms-visually-hidden">Page affichée</span>
          <select value={route.path} onChange={(e) => store.navigate(routes.find((r) => r.route.path === e.target.value)!.route)}>
            {!routes.some((r) => r.route.path === route.path) && <option value={route.path}>{route.path}</option>}
            {routes.map((r) => (
              <option key={r.route.path} value={r.route.path}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {data.locales.all.length > 1 && (
          <span className="gcms-group" role="group" aria-label="Langue de la page">
            {data.locales.all.map((locale) => {
              const target = routeIn(route, locale, data.pages, data.locales);
              return (
                <button
                  key={locale}
                  type="button"
                  className="ghost"
                  aria-pressed={language === locale}
                  title={target ? `Voir et modifier la version ${languageName(locale)}` : "Cette page n'existe pas dans cette langue"}
                  disabled={!target}
                  onClick={() => target && store.navigate(target)}
                >
                  {locale.toUpperCase()}
                </button>
              );
            })}
          </span>
        )}
        <span className={`gcms-status${dirty || (status.kind === "published" && status.notice) ? " is-dirty" : ""}`} role="status" title={pending ? `Modifié : ${pending}` : undefined}>
          {statusText(state, data.target)}
        </span>
        <span className="gcms-spacer" />
        <HistoryButtons store={store} history={history} />
        <span className="gcms-group" role="group" aria-label="Aperçu">
          {DEVICES.map((d) => (
            <button key={d.id} type="button" className="ghost" aria-pressed={device === d.id} onClick={() => setDevice(d.id)}>
              {d.label}
            </button>
          ))}
        </span>
        <a href={route.path} target="_blank" rel="noopener">Voir en ligne</a>
        {dirty && <DiscardButton store={store} confirm={confirmDiscard} setConfirm={setConfirmDiscard} />}
        {issues.length > 0 && <span className="gcms-issues" title="Voir le détail en cliquant sur Publier">{plural(issues.length, "point")} à corriger</span>}
        <button type="button" className="primary" disabled={!dirty || status.kind === "publishing"} onClick={() => publish(store, data.csrf, data.pages)}>
          Publier
        </button>
      </header>

      {draft && <DraftBanner store={store} draft={draft} onClose={() => setDraft(null)} />}
      <ErrorBanner store={store} status={status} loginNext="/admin/edit" />

      <div className="gcms-main">
        <div className="gcms-stage">
          <iframe className="gcms-frame" data-device={device} src="/admin/canvas" title={`Page « ${route.path} » en cours de modification`} />
        </div>
        <aside className="gcms-side">
          {page && <Outline store={store} state={state} issues={issues} doc={page} />}
          <Panel store={store} state={state} issues={issues} page={page} />
        </aside>
      </div>
    </div>
  );
}

/** Mounted with client:only="react" by /admin/edit. */
export default function ShellApp({ data }: { data: ShellData }) {
  const [store] = useState(() => {
    const created = createEditorStore({ docs: data.docs, pictures: data.pictures, limits: data.limits, structure: data.structure, route: data.route });
    // The canvas iframe (same origin) reads the store from here; set before the iframe renders.
    window.__giottiEditor = { store: created };
    return created;
  });
  return <Shell store={store} data={data} />;
}
