import { defineBlock, type BlockRegistry } from "../define.ts";
import { Gallery, Hero, TextImage } from "./components.tsx";
import { gallerySchema, heroSchema, textImageSchema } from "./schemas.ts";

export * from "./schemas.ts";
export { Gallery, Hero, TextImage } from "./components.tsx";

export const hero = defineBlock({
  type: "hero",
  label: "En-tête",
  schema: heroSchema,
  defaults: () => ({ title: "Nouveau titre" }),
  component: Hero,
});

export const textImage = defineBlock({
  type: "text-image",
  label: "Texte + image",
  schema: textImageSchema,
  defaults: () => ({ title: "Nouveau titre", body: [[{ text: "Votre texte ici." }]], imagePosition: "left" as const }),
  component: TextImage,
});

export const gallery = defineBlock({
  type: "gallery",
  label: "Galerie",
  schema: gallerySchema,
  defaults: () => ({ title: "Galerie", images: [] }),
  component: Gallery,
});

export const defaultBlocks: BlockRegistry = {
  [hero.type]: hero,
  [textImage.type]: textImage,
  [gallery.type]: gallery,
};

export default defaultBlocks;
