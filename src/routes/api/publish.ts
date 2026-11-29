import type { APIRoute } from "astro";
import blocks from "virtual:giotti-cms/blocks";
import data from "virtual:giotti-cms/data";
import { requireAdmin } from "../../auth/index.ts";
import { config, getEnv, getStore } from "../../runtime.ts";
import { publishSite } from "../../server/content.ts";
import { assertCsrfToken, assertSameOrigin, errorResponse, HttpError, json, methodNotAllowed, readForm } from "../../server/http.ts";
import { knownImages } from "../../server/images.ts";
import { deepl } from "../../server/translate.ts";
import { RateLimiter } from "../../server/rate-limit.ts";
import type { RawUpload } from "../../server/uploads.ts";
import { MAX_PUBLISH_BYTES } from "../../uploads.ts";

export const prerender = false;

const writes = new RateLimiter(20, 60 * 1000);

/**
 * Fields: docs (JSON: [{ doc: "page:accueil" | "data:vins", sha, content }]) and one
 * "image:<path>" file per new image. The path is only a claim: the server recomputes it from the
 * bytes (see checkUpload).
 */
async function readPublish(request: Request) {
  const form = await readForm(request, MAX_PUBLISH_BYTES);
  const docs = form.get("docs");
  let input: unknown;
  try {
    input = { docs: JSON.parse(typeof docs === "string" ? docs : "") };
  } catch {
    throw new HttpError(400, "Requête invalide");
  }
  const files: RawUpload[] = [];
  for (const [name, value] of form) {
    if (!name.startsWith("image:")) continue;
    if (typeof value === "string") throw new HttpError(400, "Requête invalide");
    files.push({ name: name.slice("image:".length), bytes: new Uint8Array(await value.arrayBuffer()) });
  }
  return { input, files };
}

/** POST /api/cms/publish — publishes every changed file of the draft, and its new images, as one commit. */
export const POST: APIRoute = async (context) => {
  try {
    assertSameOrigin(context.request, context.url);
    const session = await requireAdmin(context, "api");
    if (session instanceof Response) return session;
    assertCsrfToken(context.request, session.csrfToken);
    if (!writes.take(session.user)) throw new HttpError(429, "Trop de publications, patientez une minute");

    const { input, files } = await readPublish(context.request);
    const store = await getStore();
    const { deeplKey } = await getEnv();
    const translate =
      deeplKey && config.locales.all.length > 1
        ? deepl({ key: deeplKey, source: config.locales.default, context: config.translationContext })
        : undefined;
    const result = await publishSite(
      input,
      {
        store,
        config,
        registry: blocks,
        data,
        // Images published earlier but not deployed yet are only in the repository.
        imageExists: async (src) => knownImages.has(src) || (await store.read(src)) !== null,
        user: session.user,
        translate,
      },
      files,
    );
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
};

export const ALL: APIRoute = () => methodNotAllowed(["POST"]);
