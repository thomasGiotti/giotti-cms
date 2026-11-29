import { createContext, createElement, Fragment, useContext, type ComponentType, type ElementType, type ReactNode } from "react";
import type { LinkValue, RichText } from "./fields.ts";
import { Picture, type ResolvedImage } from "./Picture.tsx";
import { docKey, getPath, type Route, type Scope } from "./scope.ts";

export { docKey, getPath, parseDoc } from "./scope.ts";
export type { DocKey, Route, Scope } from "./scope.ts";

/**
 * <Editable> is what site components use for every editable value. On the public site it
 * renders plain HTML and nothing else. In the editor, an EditBridge (provided only by the editor
 * bundle) swaps in the editing implementation, so no editing code ever reaches public pages.
 */

export type ScopeValue = Scope & { data: Record<string, unknown> };
export const ScopeContext = createContext<ScopeValue | null>(null);

/**
 * Site data files (images resolved, already in the page's language) and the current route, for
 * every component of a page. `href` maps a default-language site link to the page's language.
 */
export type SiteContextValue = {
  data: Record<string, unknown>;
  route: Route;
  href?: (href: string) => string;
  /** Editor only: language of the files being edited, when it is not the default (keys "…@en"). */
  docLocale?: string;
};
export const SiteContext = createContext<SiteContextValue | null>(null);

type Common = { field: string; className?: string; [attr: `data-${string}`]: string | undefined };
export type EditableProps =
  | (Common & { type?: "text"; as?: ElementType; placeholder?: string })
  | (Common & { type: "richtext"; as?: ElementType; placeholder?: string })
  | (Common & { type: "image"; sizes?: string; eager?: boolean; position?: string })
  | (Common & { type: "link" });

export type EditBridge = {
  Editable: ComponentType<EditableProps>;
  /** Hook: props that make an element select a scope when clicked in the editor. */
  useSelectable: (scope: Scope) => Record<string, unknown>;
};
export const EditBridgeContext = createContext<EditBridge | null>(null);

export function useScope(): ScopeValue {
  const scope = useContext(ScopeContext);
  if (!scope) throw new Error("<Editable> doit être rendu dans un bloc ou un <DataScope>");
  return scope;
}

function useSite(): SiteContextValue {
  const site = useContext(SiteContext);
  if (!site) throw new Error("Données du site indisponibles : rendez ce composant avec BlocksRenderer ou Region");
  return site;
}

/** A site data file, e.g. useData<Wines>("vins"). Images carry their optimized variants. */
export function useData<T = Record<string, unknown>>(id: string): T {
  const data = useSite().data;
  if (!Object.hasOwn(data, id)) throw new Error(`Données inconnues : ${id}`);
  return data[id] as T;
}

export function useRoute(): Route {
  return useSite().route;
}

/** Language of the page being rendered, e.g. "en"; undefined on a single-language site. */
export function useLocale(): string | undefined {
  return useSite().route.locale;
}

/**
 * Maps links written in the default language to the page's language, for links in the site's
 * own code: const href = useHref(); <a href={href("/commander")}> → "/en/order" on English pages.
 * Links coming from content files are already mapped.
 */
export function useHref(): (href: string) => string {
  const map = useSite().href;
  return map ?? ((href: string) => href);
}

/** Makes <Editable> fields inside it refer to a data file, e.g. <DataScope data="vins" path="cuvees.2">. */
export function DataScope({ data, path = "", children }: { data: string; path?: string; children: ReactNode }) {
  const value = getPath(useData(data), path);
  const scope: ScopeValue = { doc: docKey("data", data, useContext(SiteContext)?.docLocale), path, data: (value ?? {}) as Record<string, unknown> };
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}

/** True in the editor's preview, e.g. to show the answer of a FAQ item so it can be edited. */
export function useEditing(): boolean {
  return useContext(EditBridgeContext) !== null;
}

/**
 * Puts back a scope captured earlier with useScope(), e.g. to edit a text of the block from
 * inside a <DataScope> (a label of the page shown next to each wine).
 */
export function WithScope({ scope, children }: { scope: ScopeValue; children: ReactNode }) {
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}

/**
 * Props for the root element of an item the editor can select as a whole (a wine card, an
 * event…), to show its settings: <a {...useSelectable()}>. Empty on the public site.
 */
export function useSelectable(): Record<string, unknown> {
  const bridge = useContext(EditBridgeContext);
  const scope = useContext(ScopeContext);
  // The bridge never appears or disappears within a tree, so the hook order is stable.
  return bridge && scope ? bridge.useSelectable({ doc: scope.doc, path: scope.path }) : {};
}

export function renderRich(nodes: RichText | undefined): ReactNode {
  return (nodes ?? []).map((node, i) => {
    let out: ReactNode = node.text;
    if (node.bold) out = <strong>{out}</strong>;
    if (node.italic) out = <em>{out}</em>;
    if (node.href) out = <a href={node.href}>{out}</a>;
    return <Fragment key={i}>{out}</Fragment>;
  });
}

export function Editable(props: EditableProps) {
  const bridge = useContext(EditBridgeContext);
  const scope = useScope();
  if (bridge) return <bridge.Editable {...props} />;

  const value = getPath(scope.data, props.field);
  switch (props.type) {
    case "image": {
      const { field, type, sizes, eager, position, className } = props;
      return value ? <Picture image={value as ResolvedImage} sizes={sizes} eager={eager} position={position} className={className} /> : null;
    }
    case "link": {
      const { field, type, ...attrs } = props;
      const link = value as LinkValue | undefined;
      return link ? <a href={link.href} {...attrs}>{link.label}</a> : null;
    }
    case "richtext": {
      const { field, type, as, placeholder, ...attrs } = props;
      const content = renderRich(value as RichText | undefined);
      return as ? createElement(as, attrs, content) : <>{content}</>;
    }
    default: {
      const { field, type, as, placeholder, ...attrs } = props;
      const content = typeof value === "string" ? value : "";
      return as ? createElement(as, attrs, content) : <>{content}</>;
    }
  }
}
