import { createHash } from "node:crypto";
import { imageMetadata } from "astro/assets/utils";
import type { ResolvedCmsConfig } from "../config.ts";
import { parseUploadPath, uploadPath, type UploadExt } from "../uploads.ts";
import { HttpError } from "./http.ts";
import { assertAllowedPath } from "./paths.ts";

/** Above this, decoding during the build gets slow and memory-hungry (the editor resizes anyway). */
export const MAX_IMAGE_PIXELS = 40_000_000;

export type RawUpload = { name: string; bytes: Uint8Array };
export type Upload = { path: string; bytes: Uint8Array };

/** Real format from the magic bytes; the declared type and file name are ignored. */
export function sniffImage(bytes: Uint8Array): UploadExt | null {
  const at = (offset: number, ...values: number[]) => values.every((v, i) => bytes[offset + i] === v);
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

const reject = (status: number, message: string, name: string) => new HttpError(status, message, [{ path: name, message }]);

/**
 * Checks one uploaded image: size, real format, readable dimensions, and that its name is exactly
 * the one derived from its content. Returns the path to write, already through the allowlist.
 */
export async function checkUpload({ name, bytes }: RawUpload, config: ResolvedCmsConfig): Promise<Upload> {
  const claimed = parseUploadPath(config.imagesDir, name);
  if (!claimed) throw reject(422, "Nom d'image invalide", name);
  if (!bytes.byteLength) throw reject(422, "Image vide", name);
  if (bytes.byteLength > config.maxImageBytes) throw reject(413, "Image trop lourde", name);

  const ext = sniffImage(bytes);
  if (!ext) throw reject(415, "Format d'image non supporté (JPG, PNG ou WebP)", name);
  let meta;
  try {
    meta = await imageMetadata(bytes);
  } catch {
    throw reject(422, "Image illisible", name);
  }
  const format = meta.format === "jpeg" ? "jpg" : meta.format;
  if (format !== ext) throw reject(422, "Image illisible", name);
  if (meta.width * meta.height > MAX_IMAGE_PIXELS) throw reject(422, "Image trop grande (40 mégapixels au plus)", name);

  const hash = createHash("sha256").update(bytes).digest("hex");
  const path = uploadPath(config.imagesDir, claimed.slug, hash, ext);
  if (path !== name) throw reject(422, "Nom d'image invalide", name);
  return { path: assertAllowedPath(path, config), bytes };
}
