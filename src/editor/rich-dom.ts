import { isSafeHref, normalizeRich, type RichNode, type RichText } from "../blocks/fields.ts";

/** Conversions between the rich text AST and the contentEditable DOM. */

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Same nesting as renderRich(): a > em > strong > text. Every value is escaped. */
export function richToHtml(nodes: RichText | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      let html = escapeHtml(node.text);
      if (node.bold) html = `<strong>${html}</strong>`;
      if (node.italic) html = `<em>${html}</em>`;
      if (node.href && isSafeHref(node.href)) html = `<a href="${escapeHtml(node.href)}">${html}</a>`;
      return html;
    })
    .join("");
}

type Marks = Omit<RichNode, "text">;

/**
 * Reads what the browser produced while editing. Only bold, italic and safe links survive;
 * every other tag is flattened to its text, so pasted or injected markup is dropped.
 */
export function domToRich(root: Node): RichText {
  const out: RichNode[] = [];
  const walk = (node: Node, marks: Marks) => {
    if (node.nodeType === 3) {
      out.push({ text: node.textContent ?? "", ...marks });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (tag === "BR") {
      out.push({ text: " ", ...marks });
      return;
    }
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEMPLATE") return;
    const next: Marks = { ...marks };
    const weight = el.style?.fontWeight;
    if (tag === "B" || tag === "STRONG" || weight === "bold" || Number(weight) >= 600) next.bold = true;
    if (tag === "I" || tag === "EM" || el.style?.fontStyle === "italic") next.italic = true;
    if (tag === "A") {
      const href = el.getAttribute("href") ?? "";
      if (isSafeHref(href)) next.href = href;
    }
    el.childNodes.forEach((child) => walk(child, next));
  };
  root.childNodes.forEach((child) => walk(child, {}));
  return normalizeRich(out.map((n) => ({ ...n, text: n.text.replace(/\s+/g, " ") })));
}
