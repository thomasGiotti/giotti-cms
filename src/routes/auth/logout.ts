import type { APIRoute } from "astro";
import { getAuthProvider, requireAdmin } from "../../auth/index.ts";
import { assertSameOrigin, errorResponse, HttpError, methodNotAllowed } from "../../server/http.ts";
import { safeEqual } from "../../auth/credentials.ts";

export const prerender = false;

export const POST: APIRoute = async (context) => {
  try {
    assertSameOrigin(context.request, context.url);
    const session = await requireAdmin(context, "api");
    if (session instanceof Response) return context.redirect("/auth/login", 303);
    const form = await context.request.formData();
    if (!safeEqual(String(form.get("csrf") ?? ""), session.csrfToken)) throw new HttpError(403, "Requête refusée");
    await getAuthProvider().logout(context);
    return context.redirect("/auth/login", 303);
  } catch (error) {
    return errorResponse(error);
  }
};

export const ALL: APIRoute = () => methodNotAllowed(["POST"]);
