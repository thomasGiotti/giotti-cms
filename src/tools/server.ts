import data from "virtual:giotti-cms/data";
import { requireAdmin, type AuthContext } from "../auth/index.ts";
import { config, getEnv, getStore } from "../runtime.ts";
import { readData } from "../server/content.ts";

/**
 * For the site's own admin tools (option `tools`), in an on-demand Astro page under /admin/:
 *
 *   const tool = await loadTool(Astro, ["vins", "plaquettes"]);
 *   if (tool instanceof Response) return tool;
 *
 * Same gate as the CMS pages: no session → redirect to the login page. Returns the published
 * content of the requested data files with their version (sha), to send back with publishTool().
 */
export type ToolDoc = { content: unknown; sha: string };
export type ToolData = { csrf: string; user: string; target: string | null; docs: Record<string, ToolDoc> };

export async function loadTool(context: AuthContext, ids: string[]): Promise<ToolData | Response> {
  const session = await requireAdmin(context);
  if (session instanceof Response) return session;
  const store = await getStore();
  const docs = Object.fromEntries(
    await Promise.all(
      ids.map(async (id) => {
        const { content, sha } = await readData(store, config, data, id);
        return [id, { content, sha }] as const;
      }),
    ),
  );
  const env = await getEnv();
  return { csrf: session.csrfToken, user: session.user, target: env.github ? `${env.github.repo} (${env.github.branch})` : null, docs };
}
