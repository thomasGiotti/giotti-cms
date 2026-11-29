import { slugify, UPLOAD_TYPES, uploadPath, type UploadExt } from "../uploads.ts";
import type { PendingUpload } from "./store.ts";

/**
 * Images are re-encoded in the browser before upload: this applies the EXIF orientation, drops
 * all metadata (GPS position of phone photos included), bounds the size to what the site serves
 * (2200 px variants) and keeps publish requests small. The server checks everything again.
 */

export type UploadLimits = { imagesDir: string; maxBytes: number };

export const ACCEPT = Object.keys(UPLOAD_TYPES).join(",");
const MAX_SIDE = 2400;
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

export class ImageError extends Error {
  name = "ImageError";
}

/** Opens the file picker of `doc` (the canvas or the shell, whichever got the click). */
export function pickImage(doc: Document): Promise<File | null> {
  return new Promise((resolve) => {
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ACCEPT;
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

export async function prepareImage(file: File, { imagesDir, maxBytes }: UploadLimits): Promise<PendingUpload> {
  if (!Object.hasOwn(UPLOAD_TYPES, file.type)) throw new ImageError("Format non supporté : choisissez une image JPG, PNG ou WebP.");
  if (file.size > MAX_SOURCE_BYTES) throw new ImageError("Fichier trop lourd (40 Mo au plus).");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImageError("Cette image est illisible.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // Photos stay JPEG; PNG and WebP become WebP, which keeps transparency.
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
  let blob: Blob | null = null;
  for (const quality of [0.88, 0.8, 0.7, 0.6]) {
    blob = await encode(canvas, type, quality);
    if (!blob || blob.size <= maxBytes) break;
  }
  // Browsers without a WebP encoder fall back to PNG, which is allowed too.
  const ext: UploadExt | undefined = blob ? UPLOAD_TYPES[blob.type as keyof typeof UPLOAD_TYPES] : undefined;
  if (!blob || !ext) throw new ImageError("Impossible de préparer cette image.");
  if (blob.size > maxBytes) throw new ImageError(`Image trop lourde, même compressée (${Math.round(maxBytes / 1024 / 1024)} Mo au plus).`);

  const hash = hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return { src: uploadPath(imagesDir, slugify(file.name), hash, ext), blob };
}
