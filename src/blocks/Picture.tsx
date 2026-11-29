import type { CSSProperties, ImgHTMLAttributes } from "react";
import type { ImageRef } from "./fields.ts";

/** Optimized variants computed server-side with getImage(), mirroring astro:assets <Picture>. */
export type PictureData = {
  width: number;
  height: number;
  src: string;
  srcset?: string;
  sources: { type: string; srcset: string }[];
};

/** An image field as block components receive it. */
export type ResolvedImage = ImageRef & { picture?: PictureData; preview?: string };

type Props = {
  image: ResolvedImage;
  sizes?: string;
  eager?: boolean;
  className?: string;
  position?: string;
  /** Editor only: extra attributes and handlers on the <img>. */
  imgProps?: ImgHTMLAttributes<HTMLImageElement>;
};

/** Renders the same markup as Astro's <Picture formats={["avif","webp"]} widths sizes />. */
export function Picture({ image, sizes = "100vw", eager = false, className, position, imgProps }: Props) {
  const style: CSSProperties | undefined = position ? { objectPosition: position } : undefined;
  const loading = eager ? "eager" : "lazy";
  const fetchPriority = eager ? "high" : undefined;

  if (!image.picture) {
    // Editor preview of an image that is not in the current build yet.
    return <img {...imgProps} src={image.preview} alt={image.alt} className={className} style={style} loading={loading} decoding="async" />;
  }

  const { picture } = image;
  return (
    <picture>
      {picture.sources.map((source) => (
        <source key={source.type} srcSet={source.srcset} type={source.type} sizes={sizes} />
      ))}
      <img
        {...imgProps}
        src={picture.src}
        srcSet={picture.srcset}
        alt={image.alt}
        sizes={sizes}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        width={picture.width}
        height={picture.height}
        className={className}
        style={style}
      />
    </picture>
  );
}
