import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type FocusEvent,
  type ImgHTMLAttributes,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { getPath, parseDoc, useScope, type EditableProps, type Scope } from "../blocks/Editable.tsx";
import { isSafeHref, type LinkValue, type RichText } from "../blocks/fields.ts";
import { Picture, type ResolvedImage } from "../blocks/Picture.tsx";
import { ImageError, pickImage, prepareImage } from "./images.ts";
import { domToRich, richToHtml } from "./rich-dom.ts";
import { sameScope, type EditorStore } from "./store.ts";

/** Editing implementation of <Editable>, injected through EditBridgeContext in the canvas only. */

export const StoreContext = createContext<EditorStore | null>(null);

function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error("StoreContext manquant");
  return store;
}

const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
/** Scope without its data, as the store keeps it. */
const target = (scope: Scope): Scope => ({ doc: scope.doc, path: scope.path });

/** Pasting always inserts plain text on a single line. */
function pastePlain(e: ClipboardEvent<HTMLElement>) {
  e.preventDefault();
  const text = e.clipboardData.getData("text/plain").replace(/\s*[\r\n]+\s*/g, " ");
  e.currentTarget.ownerDocument.execCommand("insertText", false, text);
}

function EditableText(props: Extract<EditableProps, { type?: "text" }>) {
  const { field, type, as, placeholder, ...attrs } = props;
  const scope = useScope();
  const store = useStore();
  const value = String(getPath(scope.data, field) ?? "");
  const ref = useRef<HTMLElement>(null);

  // Uncontrolled: React never re-renders the text node while typing, which would move the caret.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== value) el.textContent = value;
  }, [value]);

  return createElement(as ?? "span", {
    ...attrs,
    ref,
    contentEditable: "plaintext-only",
    suppressContentEditableWarning: true,
    spellCheck: true,
    "data-gcms-field": field,
    "data-placeholder": placeholder ?? "…",
    // Editing a text selects what it belongs to, so the panel shows its other settings.
    onFocus: () => store.select(target(scope)),
    onInput: (e: { currentTarget: HTMLElement }) =>
      store.setField(scope, field, (e.currentTarget.textContent ?? "").replace(/[\r\n]+/g, " ")),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.currentTarget.blur();
      }
    },
    onPaste: pastePlain,
  });
}

function EditableRich(props: Extract<EditableProps, { type: "richtext" }>) {
  const { field, type, as, placeholder, ...attrs } = props;
  const scope = useScope();
  const store = useStore();
  const value = getPath(scope.data, field) as RichText | undefined;
  const ref = useRef<HTMLElement>(null);
  const lastHtml = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const html = richToHtml(value);
    if (el && html !== lastHtml.current) {
      // richToHtml escapes every text and only emits strong/em/a with checked hrefs.
      el.innerHTML = html;
      lastHtml.current = html;
    }
  }, [value]);

  return createElement(as ?? "span", {
    ...attrs,
    ref,
    contentEditable: true,
    suppressContentEditableWarning: true,
    spellCheck: true,
    "data-gcms-field": field,
    "data-gcms-rich": "",
    "data-placeholder": placeholder ?? "…",
    onFocus: () => store.select(target(scope)),
    onInput: (e: { currentTarget: HTMLElement }) => {
      const nodes = domToRich(e.currentTarget);
      lastHtml.current = richToHtml(nodes);
      store.setField(scope, field, nodes);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const doc = e.currentTarget.ownerDocument;
      if (e.key === "Enter") e.preventDefault();
      else if (isMod(e) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        doc.execCommand("bold");
      } else if (isMod(e) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        doc.execCommand("italic");
      } else if (isMod(e) && e.key.toLowerCase() === "u") e.preventDefault();
    },
    onPaste: pastePlain,
  });
}

/** Address of a link field, edited in a small popover while its label has the focus. */
function LinkPopover({ anchor, href, onChange, onLeave }: { anchor: HTMLElement; href: string; onChange: (href: string) => void; onLeave: (e: FocusEvent) => void }) {
  const [value, setValue] = useState(href);
  const [rect, setRect] = useState(() => anchor.getBoundingClientRect());
  useEffect(() => {
    const update = () => setRect(anchor.getBoundingClientRect());
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [anchor]);
  const valid = isSafeHref(value);
  return (
    <div className="gcms-format gcms-linkpop" style={{ top: rect.bottom + 8, left: rect.left + rect.width / 2 }} data-gcms-popover="" onBlur={onLeave}>
      <label>
        Adresse
        <input
          value={value}
          placeholder="/vins ou https://…"
          onChange={(e) => {
            const next = e.target.value.trim();
            setValue(next);
            if (isSafeHref(next)) onChange(next);
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), anchor.focus())}
        />
      </label>
      {!valid && <p>Adresse non autorisée : /page, #ancre, https://, mailto: ou tel:</p>}
    </div>
  );
}

function EditableLink(props: Extract<EditableProps, { type: "link" }>) {
  const { field, type, ...attrs } = props;
  const scope = useScope();
  const store = useStore();
  const link = getPath(scope.data, field) as LinkValue | undefined;
  const ref = useRef<HTMLAnchorElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && link && el.textContent !== link.label) el.textContent = link.label;
  }, [link?.label]);

  // Closes when the focus leaves both the label and the popover.
  const leave = (e: FocusEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next && (ref.current?.contains(next) || ref.current?.ownerDocument.querySelector("[data-gcms-popover]")?.contains(next))) return;
    setOpen(false);
  };

  if (!link) return null;
  return (
    <>
      <a
        {...attrs}
        ref={ref}
        href={link.href}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        data-gcms-field={field}
        data-gcms-href={link.href}
        // Never navigate away from the editor.
        onClick={(e) => e.preventDefault()}
        // The address is part of the structure: only the label is editable when it is locked.
        onFocus={() => (store.select(target(scope)), setOpen(store.structure === "editable"))}
        onBlur={leave}
        onInput={(e) => store.setField(scope, field, { ...link, label: (e.currentTarget.textContent ?? "").replace(/[\r\n]+/g, " ") })}
        onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        onPaste={pastePlain}
      />
      {open &&
        ref.current &&
        createPortal(
          <LinkPopover anchor={ref.current} href={link.href} onChange={(href) => store.setField(scope, field, { ...link, href })} onLeave={leave} />,
          ref.current.ownerDocument.body,
        )}
    </>
  );
}

/** Click on an image to replace it; the panel then asks for its alt text. */
function EditableImage(props: Extract<EditableProps, { type: "image" }>) {
  const { field, sizes, eager, position, className } = props;
  const scope = useScope();
  const store = useStore();
  const image = getPath(scope.data, field) as ResolvedImage | undefined;
  const [busy, setBusy] = useState(false);
  // A translation only holds the alt text: the picture itself changes in the default language.
  const translated = Boolean(parseDoc(scope.doc).locale);

  async function replace() {
    if (busy) return;
    store.select(target(scope), translated ? { field: `${field}.alt` } : {});
    if (translated) return;
    const file = await pickImage(document);
    if (!file) return;
    setBusy(true);
    try {
      store.setImage(scope, field, await prepareImage(file, store.limits));
    } catch (error) {
      store.setStatus({ kind: "error", message: error instanceof ImageError ? error.message : "Impossible de préparer cette image." });
    } finally {
      setBusy(false);
    }
  }

  if (!image) return null;
  if (!image.picture && !image.preview) {
    return (
      <button type="button" className={`gcms-image-empty ${className ?? ""}`} data-gcms-image={field} onClick={replace}>
        {busy ? "Préparation…" : "Choisir une image"}
      </button>
    );
  }
  return (
    <Picture
      image={image}
      sizes={sizes}
      eager={eager}
      position={position}
      className={className}
      imgProps={{
        "data-gcms-image": field,
        "data-gcms-busy": busy ? "" : undefined,
        title: translated ? "L'image se change sur la version française ; ici, son texte alternatif" : "Cliquer pour remplacer l'image",
        onClick: replace,
      } as ImgHTMLAttributes<HTMLImageElement>}
    />
  );
}

/** EditBridge.useSelectable: clicking an item selects it; the selected one is outlined. */
export function useSelectableImpl(scope: Scope): Record<string, unknown> {
  const store = useStore();
  const selected = useSyncExternalStore(store.subscribe, () => sameScope(store.getState().selected, scope));
  return {
    onPointerDown: () => store.select(target(scope)),
    "data-gcms-selectable": "",
    "data-gcms-selected": selected ? "" : undefined,
  };
}

export function EditableImpl(props: EditableProps) {
  switch (props.type) {
    case "richtext":
      return <EditableRich {...props} />;
    case "link":
      return <EditableLink {...props} />;
    case "image":
      return <EditableImage {...props} />;
    default:
      return <EditableText {...props} />;
  }
}
