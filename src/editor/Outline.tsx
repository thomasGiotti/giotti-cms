import { useState, type DragEvent } from "react";
import { blockSummary } from "./schema-info.ts";
import { parseDoc, type DocKey } from "../blocks/Editable.tsx";
import type { PageContent } from "../blocks/define.ts";
import { blockIdOf, blockScope, type EditorState, type EditorStore, type Issue } from "./store.ts";

/**
 * Structure of the page: select a block. When the structure is not locked, also reorder blocks
 * (drag & drop or Alt + arrows) and add new ones.
 */

type Drop = { id: string; after: boolean };

function AddBlock({ store, state, doc, blocks }: { store: EditorStore; state: EditorState; doc: DocKey; blocks: PageContent["blocks"] }) {
  const [open, setOpen] = useState(false);
  const types = state.catalog?.blocks ?? [];
  const current = state.selected?.doc === doc ? blockIdOf(state.selected) : null;
  const selected = blocks.findIndex((b) => b.id === current);
  const at = selected >= 0 ? selected + 1 : blocks.length;
  return (
    <div className="gcms-addblock">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!types.length}>
        + Ajouter un bloc
      </button>
      {open && (
        <ul role="menu">
          {types.map((t) => (
            <li key={t.type}>
              <button type="button" role="menuitem" onClick={() => (store.addBlock(doc, t.type, t.defaults(), at), setOpen(false))}>
                {t.label}
              </button>
            </li>
          ))}
          <li className="gcms-hint">{selected >= 0 ? "Inséré après le bloc sélectionné" : "Ajouté en bas de la page"}</li>
        </ul>
      )}
    </div>
  );
}

export function Outline({ store, state, issues, doc }: { store: EditorStore; state: EditorState; issues: Issue[]; doc: DocKey }) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const blocks = (state.content[doc] as PageContent | undefined)?.blocks ?? [];
  const current = state.selected?.doc === doc ? blockIdOf(state.selected) : null;
  // Blocks are added and moved in the default language; a translation follows.
  const editable = store.structure === "editable" && !parseDoc(doc).locale;
  const invalid = new Set(issues.filter((i) => i.doc === doc).map((i) => /^blocks\.#([^.]+)/.exec(i.path)?.[1]));

  function over(e: DragEvent<HTMLLIElement>, id: string) {
    if (!dragged) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
  }

  function dropped(e: DragEvent) {
    e.preventDefault();
    if (dragged && drop) {
      const from = blocks.findIndex((b) => b.id === dragged);
      let to = blocks.findIndex((b) => b.id === drop.id) + (drop.after ? 1 : 0);
      if (from < to) to--;
      store.moveBlock(doc, dragged, to);
    }
    setDragged(null);
    setDrop(null);
  }

  return (
    <section className="gcms-outline">
      <header>
        <h2>{editable ? "Blocs de la page" : "Sections de la page"}</h2>
      </header>
      <ol onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}>
        {blocks.map((block, i) => {
          const type = state.catalog?.blocks.find((t) => t.type === block.type);
          const classes = ["gcms-outline-item"];
          if (block.id === current) classes.push("is-selected");
          if (block.id === dragged) classes.push("is-dragged");
          if (drop?.id === block.id) classes.push(drop.after ? "drop-after" : "drop-before");
          return (
            <li
              key={block.id}
              className={classes.join(" ")}
              draggable={editable}
              tabIndex={0}
              aria-current={block.id === current || undefined}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", block.id);
                setDragged(block.id);
              }}
              onDragOver={(e) => over(e, block.id)}
              onDrop={dropped}
              onDragEnd={() => (setDragged(null), setDrop(null))}
              onClick={() => store.select(blockScope(doc, block.id), { scroll: true })}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  store.select(blockScope(doc, block.id), { scroll: true });
                } else if (editable && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                  e.preventDefault();
                  store.moveBlock(doc, block.id, i + (e.key === "ArrowUp" ? -1 : 1));
                }
              }}
            >
              {editable && <span className="gcms-grip" aria-hidden="true">⋮⋮</span>}
              <span className="gcms-outline-text">
                <strong>{type?.label ?? block.type}</strong>
                <small>{type ? blockSummary(type.schema, block.data) : ""}</small>
              </span>
              {invalid.has(block.id) && <span className="gcms-dot" title="À corriger avant de publier" />}
            </li>
          );
        })}
      </ol>
      {!blocks.length && <p className="gcms-hint">La page est vide.</p>}
      {editable && <AddBlock store={store} state={state} doc={doc} blocks={blocks} />}
    </section>
  );
}
