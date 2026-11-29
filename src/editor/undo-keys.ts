import { useEffect } from "react";
import type { EditorStore } from "./store.ts";

/**
 * Ctrl/Cmd + Z, Ctrl/Cmd + Shift + Z and Ctrl + Y drive the editor history everywhere (canvas
 * and panel), replacing the browser's own undo, which knows nothing about the draft.
 */
export function useUndoKeys(doc: Document, store: EditorStore) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (key === "y" && !e.shiftKey) {
        e.preventDefault();
        store.redo();
      }
    };
    doc.addEventListener("keydown", onKey, true);
    return () => doc.removeEventListener("keydown", onKey, true);
  }, [doc, store]);
}
