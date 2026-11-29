import { safeEqual } from "../auth/credentials.ts";

/** Errors whose message is safe to show to the client. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return json({ error: error.message, ...(error.details ? { details: error.details } : {}) }, error.status);
  }
  // Log the real cause server-side only.
  console.error("[giotti-cms]", error);
  return json({ error: "Erreur interne" }, 500);
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Cross-site request check for every write. Astro's security.checkOrigin skips JSON bodies,
 * so the CMS does its own: Sec-Fetch-Site when the browser sends it, Origin otherwise.
 * Origin is compared by host only: behind a proxy or tunnel (ngrok) the server sees http://
 * while the browser is on https://, and the host alone is what a cross-site request cannot fake.
 */
export function assertSameOrigin(request: Request, url: URL) {
  if (!UNSAFE_METHODS.has(request.method)) return;
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const ok = site ? site === "same-origin" : sameHost(origin, url);
  if (!ok) throw new HttpError(403, "Requête refusée");
}

export function sameHost(origin: string | null, url: URL) {
  if (!origin) return false;
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}

export function assertCsrfToken(request: Request, expected: string) {
  const token = request.headers.get("x-csrf-token") ?? "";
  if (!token || !safeEqual(token, expected)) throw new HttpError(403, "Requête refusée");
}

const MAX_JSON_BYTES = 1024 * 1024;

/** Reads a JSON body with a size cap and a strict content type. */
export async function readJson(request: Request, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;|$)/i.test(type)) throw new HttpError(415, "Type de contenu non supporté");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "Requête trop volumineuse");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new HttpError(413, "Requête trop volumineuse");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "JSON invalide");
  }
}

/** Reads a body into memory, stopping as soon as it exceeds the cap (Content-Length can lie). */
async function readCapped(request: Request, maxBytes: number) {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "Requête trop volumineuse");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      // Stop reading; the runtime discards the rest of the body.
      reader.releaseLock();
      throw new HttpError(413, "Requête trop volumineuse");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Reads a multipart/form-data body with a size cap. */
export async function readForm(request: Request, maxBytes: number): Promise<FormData> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;\s*boundary=/i.test(type)) throw new HttpError(415, "Type de contenu non supporté");
  const body = await readCapped(request, maxBytes);
  try {
    return await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    throw new HttpError(400, "Formulaire invalide");
  }
}

export function methodNotAllowed(allowed: string[]) {
  return new Response(null, { status: 405, headers: { allow: allowed.join(", ") } });
}
