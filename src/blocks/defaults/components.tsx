import { Editable } from "../Editable.tsx";
import type { BlockProps } from "../define.ts";
import type { GalleryData, HeroData, TextImageData } from "./schemas.ts";
import "./defaults.css";

/** Neutral markup for the default blocks. Sites restyle the gcms-* classes or swap components. */

export function Hero({ data }: BlockProps<HeroData>) {
  return (
    <section className="gcms-hero">
      {data.eyebrow && <Editable as="p" field="eyebrow" className="gcms-eyebrow" />}
      <h1>
        <Editable field="title" />
        {data.titleAccent && <em> <Editable field="titleAccent" /></em>}
      </h1>
      {data.lede && <Editable as="p" field="lede" className="gcms-lede" />}
      {data.image && <Editable type="image" field="image" eager className="gcms-hero-img" />}
    </section>
  );
}

export function TextImage({ data }: BlockProps<TextImageData>) {
  return (
    <section className={`gcms-text-image gcms-image-${data.imagePosition}`}>
      {data.image && (
        <figure>
          <Editable type="image" field="image" sizes="(max-width: 800px) 100vw, 50vw" />
          {data.caption && <Editable as="figcaption" field="caption" />}
        </figure>
      )}
      <div className="gcms-text">
        {data.eyebrow && <Editable as="p" field="eyebrow" className="gcms-eyebrow" />}
        {data.title && (
          <h2>
            <Editable field="title" />
            {data.titleAccent && <em> <Editable field="titleAccent" /></em>}
          </h2>
        )}
        {data.lede && <Editable as="p" field="lede" className="gcms-lede" />}
        {data.body.map((_, i) => (
          <Editable key={i} as="p" type="richtext" field={`body.${i}`} />
        ))}
        {data.quote && <Editable as="blockquote" field="quote" />}
      </div>
    </section>
  );
}

export function Gallery({ data }: BlockProps<GalleryData>) {
  return (
    <section className="gcms-gallery">
      {data.eyebrow && <Editable as="p" field="eyebrow" className="gcms-eyebrow" />}
      {data.title && (
        <h2>
          <Editable field="title" />
          {data.titleAccent && <em> <Editable field="titleAccent" /></em>}
        </h2>
      )}
      <div className="gcms-gallery-grid">
        {data.images.map((item, i) => (
          <figure key={i} className={`gcms-tile gcms-tile-${item.size}`}>
            <Editable type="image" field={`images.${i}.image`} sizes="(max-width: 700px) 100vw, 33vw" />
          </figure>
        ))}
      </div>
      {data.cta && <Editable type="link" field="cta" className="gcms-cta" />}
    </section>
  );
}
