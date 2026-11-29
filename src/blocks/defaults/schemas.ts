import { z } from "astro/zod";
import { image, link, list, richtext, select, text } from "../fields.ts";

/**
 * Schemas of the three default blocks. They are deliberately generic so a site can keep them and
 * only swap the React component to match its own design (see README, "Adapter au design du site").
 */

export const heroSchema = z.strictObject({
  eyebrow: text({ label: "Surtitre", max: 80, optional: true }),
  title: text({ label: "Titre", max: 120 }),
  titleAccent: text({ label: "Titre (suite en italique)", max: 120, optional: true }),
  lede: text({ label: "Chapeau", max: 400, optional: true }),
  image: image({ label: "Image", optional: true }),
});

export const textImageSchema = z.strictObject({
  eyebrow: text({ label: "Surtitre", max: 80, optional: true }),
  title: text({ label: "Titre", max: 160, optional: true }),
  titleAccent: text({ label: "Titre (suite en italique)", max: 160, optional: true }),
  lede: text({ label: "Chapeau", max: 600, optional: true }),
  body: list(richtext({ label: "Paragraphe", max: 3000 }), { label: "Paragraphes", max: 20 }).default([]),
  image: image({ label: "Image", optional: true }),
  caption: text({ label: "Légende", max: 200, optional: true }),
  quote: text({ label: "Citation", max: 400, optional: true }),
  imagePosition: select({ label: "Position de l'image", options: ["left", "right"], fallback: "left", labels: { left: "À gauche", right: "À droite" } }),
});

export const gallerySchema = z.strictObject({
  eyebrow: text({ label: "Surtitre", max: 80, optional: true }),
  title: text({ label: "Titre", max: 160, optional: true }),
  titleAccent: text({ label: "Titre (suite en italique)", max: 160, optional: true }),
  images: list(
    z.strictObject({
      image: image({ label: "Image" }),
      size: select({ label: "Format", options: ["normal", "tall", "wide"], fallback: "normal", labels: { normal: "Normal", tall: "Haut", wide: "Large" } }),
    }),
    { label: "Images", max: 40, editable: true },
  ),
  cta: link({ label: "Lien", optional: true }),
});

export type HeroData = z.output<typeof heroSchema>;
export type TextImageData = z.output<typeof textImageSchema>;
export type GalleryData = z.output<typeof gallerySchema>;
