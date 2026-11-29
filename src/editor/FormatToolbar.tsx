import { useEffect, useRef, useState, type FormEvent } from "react";
import { isSafeHref } from "../blocks/fields.ts";

/** Small floating toolbar for rich text: bold, italic, link. Lives inside the canvas iframe. */
export function FormatToolbar() {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState("");
  const [error, setError] = useState("");
  const savedRange = useRef<Range | null>(null);

  useEffect(() => {
    const update = () => {
      if (linking) return;
      const selection = document.getSelection();
      const node = selection?.anchorNode;
      const host = (node instanceof Element ? node : node?.parentElement)?.closest("[data-gcms-rich]");
      if (!selection || selection.isCollapsed || !host) return setRect(null);
      setRect(selection.getRangeAt(0).getBoundingClientRect());
    };
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", update, true);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [linking]);

  if (!rect) return null;

  const run = (command: string, value?: string) => document.execCommand(command, false, value);
  const keepSelection = (e: { preventDefault(): void }) => e.preventDefault();

  const openLink = () => {
    const selection = document.getSelection();
    savedRange.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    const anchor = selection?.anchorNode?.parentElement?.closest("a");
    setHref(anchor?.getAttribute("href") ?? "");
    setError("");
    setLinking(true);
  };

  const applyLink = (e: FormEvent) => {
    e.preventDefault();
    const value = href.trim();
    if (value && !isSafeHref(value)) return setError("Lien non autorisé (https://…, /page, mailto:, tel:)");
    const selection = document.getSelection();
    if (savedRange.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
    }
    run(value ? "createLink" : "unlink", value || undefined);
    setLinking(false);
    setRect(null);
  };

  const top = Math.max(8, rect.top - 44);
  const left = Math.max(8, rect.left + rect.width / 2);

  return (
    <div className="gcms-format" style={{ top, left }} onMouseDown={linking ? undefined : keepSelection} role="toolbar" aria-label="Mise en forme">
      {linking ? (
        <form onSubmit={applyLink}>
          <input autoFocus value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://… ou /page" aria-label="Adresse du lien" />
          <button type="submit">OK</button>
          <button type="button" onClick={() => setLinking(false)}>Annuler</button>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : (
        <>
          <button type="button" onClick={() => run("bold")} aria-label="Gras"><b>G</b></button>
          <button type="button" onClick={() => run("italic")} aria-label="Italique"><i>I</i></button>
          <button type="button" onClick={openLink} aria-label="Lien">Lien</button>
        </>
      )}
    </div>
  );
}
