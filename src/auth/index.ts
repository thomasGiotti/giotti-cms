import { dev, getEnv } from "../runtime.ts";
import { createCredentialsProvider } from "./credentials.ts";
import type { AdminSession, AuthContext, AuthProvider } from "./types.ts";

export type { AdminSession, AuthContext, AuthProvider } from "./types.ts";

let provider: AuthProvider | undefined;

/** The one place that decides how admins authenticate. Swap this line to change mechanism. */
export function getAuthProvider(): AuthProvider {
  provider ??= createCredentialsProvider({ getEnv, dev });
  return provider;
}

/**
 * Gate for every admin page and API route. Returns the session, or the Response to send back:
 * a redirect to the login page for pages, a 401 JSON for the API.
 */
export async function requireAdmin(
  context: AuthContext,
  mode: "page" | "api" = "page",
): Promise<AdminSession | Response> {
  const session = await getAuthProvider().getSession(context);
  if (session) return session;
  if (mode === "api") {
    return new Response(JSON.stringify({ error: "Session expirée, reconnectez-vous" }), {
      status: 401,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  const next = encodeURIComponent(context.url.pathname);
  return new Response(null, { status: 302, headers: { location: `/auth/login?next=${next}` } });
}
