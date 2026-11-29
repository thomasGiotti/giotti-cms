import type { ImageMetadata } from "astro";
import { getImage } from "astro:assets";
import config from "virtual:giotti-cms/config";
import { imageRefs } from "../blocks/images.ts";
import type { PictureData } from "../blocks/Picture.tsx";

/** Every image under src/assets, keyed by its project path ("src/assets/images/x.jpg"). */
const modules = import.meta.glob<{ default: ImageMetadata }>("/src/assets/**/*.{jpg,jpeg,png,webp,JPG,JPEG,PNG,WEBP}", {
  eager: true,
});
export const knownImages = new Map(Object.entries(modules).map(([path, mod]) => [path.slice(1), mod.default]));

/**
 * For site code reading data files: the image of a field, ready for <Picture>/<Image>.
 * `import { assetImage } from "@giotti/cms/images"`. A missing file fails the build.
 */
export function assetImage(src: string): ImageMetadata {
  const meta = knownImages.get(src);
  if (!meta) throw new Error(`[giotti-cms] Image introuvable : ${src}`);
  return meta;
}

const MIME = { avif: "image/avif", webp: "image/webp" } as const;
const FALLBACK = new Set(["jpg", "jpeg", "gif"]);

/** Same variants as <Picture formats widths>, so URLs (and generated files) are shared. */
export async function pictureFor(src: string): Promise<PictureData | undefined> {
  const meta = knownImages.get(src);
  if (!meta) return undefined;
  // Largeurs plus grandes que l'original écartées, mais l'original lui-même est toujours proposé :
  // sans lui, une photo de 2000 px s'arrêtait à 1600 px et paraissait floue sur grand écran.
  const fit = config.images.widths.filter((w) => w < meta.width);
  const widths = [...fit, meta.width];
  const sources = await Promise.all(
    config.images.formats.map(async (format) => {
      const image = await getImage({ src: meta, widths, format });
      return { type: MIME[format], srcset: image.srcSet.attribute };
    }),
  );
  const fallback = await getImage({ src: meta, widths, format: FALLBACK.has(meta.format) ? meta.format : "png" });
  return {
    width: meta.width,
    height: meta.height,
    src: fallback.src,
    srcset: fallback.srcSet.values.length ? fallback.srcSet.attribute : undefined,
    sources,
  };
}

export async function picturesFor(value: unknown): Promise<Record<string, PictureData>> {
  const entries = await Promise.all([...imageRefs(value)].map(async (src) => [src, await pictureFor(src)] as const));
  return Object.fromEntries(entries.filter((e): e is readonly [string, PictureData] => Boolean(e[1])));
}
