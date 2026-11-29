import { getSecret } from "astro:env/server";
import config from "virtual:giotti-cms/config";
import { ENV_VARS, OPTIONAL_ENV_VARS, validateEnv, type CmsEnv } from "./server/env.ts";
import { GitHubStore, LocalStore, type ContentStore } from "./server/store.ts";

/** Per-instance singletons used by the injected routes. Not imported by unit tests. */

export const dev = import.meta.env.DEV;
export { config };

let envPromise: Promise<CmsEnv> | undefined;

/**
 * Validated once per server instance. In production a missing or weak secret rejects here, and
 * the middleware turns that into a 503 for every CMS route: the admin refuses to run.
 */
export function getEnv(): Promise<CmsEnv> {
  envPromise ??= validateEnv(Object.fromEntries([...ENV_VARS, ...OPTIONAL_ENV_VARS].map((name) => [name, getSecret(name)])), { dev });
  return envPromise;
}

let store: ContentStore | undefined;

export async function getStore(): Promise<ContentStore> {
  const env = await getEnv();
  store ??= env.github ? new GitHubStore(env.github) : new LocalStore(process.cwd());
  return store;
}
