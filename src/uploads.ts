/**
 * Naming of uploaded images, shared by the editor and the server. Names are content-addressed
 * ("<slug>-<sha256 prefix>.<ext>"): the server recomputes the name from the bytes it receives and
 * refuses any other path, so the client never chooses where a file is written.
 */

export const UPLOAD_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type UploadExt = (typeof UPLOAD_TYPES)[keyof typeof UPLOAD_TYPES];
export const UPLOAD_MIME: Record<UploadExt, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export const UPLOAD_HASH_LENGTH = 16;
/** Requests to the publish API are capped below Vercel's 4.5 MB limit on function bodies. */
export const MAX_PUBLISH_BYTES = 4 * 1024 * 1024;
export const MAX_UPLOADS_PER_PUBLISH = 10;

/** "Photo d'été (1).JPG" -> "photo-d-ete-1" */
export function slugify(fileName: string) {
  const slug = fileName
    .replace(/\.[^.]*$/, "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "image";
}

export function uploadPath(imagesDir: string, slug: string, hash: string, ext: UploadExt) {
  return `${imagesDir}/${slug}-${hash.slice(0, UPLOAD_HASH_LENGTH)}.${ext}`;
}

/** Splits a path produced by uploadPath(), or returns null. */
export function parseUploadPath(imagesDir: string, path: string) {
  if (typeof path !== "string" || !path.startsWith(`${imagesDir}/`)) return null;
  const match = /^([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)-([a-f0-9]{16})\.(jpg|png|webp)$/.exec(path.slice(imagesDir.length + 1));
  return match ? { slug: match[1], hash: match[2], ext: match[3] as UploadExt } : null;
}
