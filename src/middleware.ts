import { randomBytes } from "node:crypto";
import { defineMiddleware } from "astro/middleware";
import { addNonce, framePolicy, isCmsPath, securityHeaders } from "./server/headers.ts";
import { EnvError } from "./server/env.ts";
import { dev, getEnv } from "./runtime.ts";

/** Runs only on CMS routes; the public static site is left untouched. */
export const onRequest = defineMiddleware(async (context, next) => {
  if (!isCmsPath(context.url.pathname)) return next();

  const nonce = randomBytes(16).toString("base64");
  context.locals.cmsNonce = nonce;
  const headers = securityHeaders(nonce, dev, framePolicy(context.url.pathname));

  let response: Response;
  try {
    await getEnv();
    response = await next();
  } catch (error) {
    // Fail closed: a misconfigured production admin serves nothing but a generic 503.
    console.error("[giotti-cms]", error instanceof EnvError ? error.message : error);
    response = new Response("CMS indisponible", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  const isHtml = response.headers.get("content-type")?.includes("text/html");
  // Redirect responses can have immutable headers: copy before decorating.
  const decorated = isHtml && response.body
    ? new Response(addNonce(await response.text(), nonce), response)
    : new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) decorated.headers.set(name, value);
  decorated.headers.delete("content-length");
  return decorated;
});
