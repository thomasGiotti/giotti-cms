import type { APIRoute } from "astro";
import { requireAdmin } from "../../auth/index.ts";
import { config, getStore } from "../../runtime.ts";
import { errorResponse, methodNotAllowed } from "../../server/http.ts";
import { assertAllowedPath, PathError } from "../../server/paths.ts";
import { sniffImage } from "../../server/uploads.ts";
import { IMAGE_SRC } from "../../blocks/fields.ts";
import { UPLOAD_MIME } from "../../uploads.ts";

export const prerender = false;

const notFound = () => new Response("Image introuvable", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * GET /api/cms/image?src=src/assets/cms/x.webp — editor preview of an image that is published
 * but not deployed yet (so not optimized by the current build). Admin only, images folder only.
 */
export const GET: APIRoute = async (context) => {
  try {
    const session = await requireAdmin(context, "api");
    if (session instanceof Response) return session;
    const src = context.url.searchParams.get("src") ?? "";
    if (!IMAGE_SRC.test(src)) return notFound();
    try {
      assertAllowedPath(src, config);
    } catch (error) {
      if (error instanceof PathError) return notFound();
      throw error;
    }
    const bytes = await (await getStore()).readBytes(src);
    const ext = bytes && sniffImage(bytes);
    if (!bytes || !ext) return notFound();
    return new Response(bytes, { headers: { "content-type": UPLOAD_MIME[ext], "content-disposition": "inline" } });
  } catch (error) {
    return errorResponse(error);
  }
};

export const ALL: APIRoute = () => methodNotAllowed(["GET"]);
