import { IMAGE_SRC, type ImageRef } from "./fields.ts";
import type { PictureData } from "./Picture.tsx";

/** Pure helpers shared by the server renderer and the editor (no astro:assets here). */

export function isImageRef(value: unknown): value is ImageRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.src === "string" && typeof v.alt === "string" && IMAGE_SRC.test(v.src);
}

/** Every image path referenced anywhere in a page. */
export function imageRefs(value: unknown, out = new Set<string>()): Set<string> {
  if (isImageRef(value)) out.add(value.src);
  else if (Array.isArray(value)) value.forEach((v) => imageRefs(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => imageRefs(v, out));
  return out;
}

/** Copy of a page where each image field carries its optimized variants (or a preview URL). */
export function withPictures<T>(value: T, pictures: Record<string, PictureData>, previews: Record<string, string> = {}): T {
  if (isImageRef(value)) {
    const { src, alt } = value;
    return { src, alt, picture: pictures[src], preview: previews[src] } as T;
  }
  if (Array.isArray(value)) return value.map((v) => withPictures(v, pictures, previews)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withPictures(v, pictures, previews)])) as T;
  }
  return value;
}
