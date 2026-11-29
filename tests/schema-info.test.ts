import { describe, expect, it } from "vitest";
import { gallerySchema, textImageSchema } from "../src/blocks/defaults/schemas.ts";
import { blockSummary, describeBlock, emptyItem } from "../src/editor/schema-info.ts";

describe("lecture des schémas pour le panneau", () => {
  it("décrit les champs d'un bloc dans l'ordre", () => {
    const fields = Object.fromEntries(describeBlock(textImageSchema));
    expect(Object.keys(fields)).toEqual(["eyebrow", "title", "titleAccent", "lede", "body", "image", "caption", "quote", "imagePosition"]);
    expect(fields.eyebrow).toEqual({ kind: "text", label: "Surtitre", optional: true, max: 80 });
    expect(fields.image).toEqual({ kind: "image", label: "Image", optional: true });
    expect(fields.imagePosition).toMatchObject({
      kind: "select",
      optional: false,
      options: [{ value: "left", label: "À gauche" }, { value: "right", label: "À droite" }],
    });
    expect(fields.body).toMatchObject({ kind: "list", max: 20, item: { kind: "field", field: { kind: "richtext" } } });
  });

  it("crée un élément de liste qui demande une image", () => {
    const [, images] = describeBlock(gallerySchema).find(([key]) => key === "images")!;
    if (images.kind !== "list") throw new Error();
    const item = emptyItem(images.item);
    expect(item).toEqual({ image: { src: "", alt: "" }, size: "normal" });
    // Invalid until an image and its alt text are chosen.
    expect(gallerySchema.safeParse({ images: [item] }).success).toBe(false);
  });

  it("résume un bloc par son premier texte", () => {
    expect(blockSummary(textImageSchema, { eyebrow: "", title: "Notre histoire" })).toBe("Notre histoire");
  });
});
