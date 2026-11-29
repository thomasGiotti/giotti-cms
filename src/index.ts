import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import react from "@astrojs/react";
import type { AstroIntegration } from "astro";
import { resolveConfig, type CmsOptions } from "./config.ts";
import { EnvError, validateEnv } from "./server/env.ts";
import { assertConfigPaths } from "./server/paths.ts";
import { buildPdfs, devPdfMiddleware } from "./pdf.ts";

export type { CmsOptions, CmsPageOptions, ResolvedCmsConfig } from "./config.ts";

const route = (path: string) => new URL(`./routes/${path}`, import.meta.url);
const own = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Giotti CMS. The host site only adds `giottiCms({ pages })` and an adapter: public pages stay
 * prerendered, the CMS injects its own on-demand routes and a middleware scoped to them.
 */
export default function giottiCms(options: CmsOptions): AstroIntegration {
  const config = resolveConfig(options);
  /** Where Astro writes prerendered pages and assets: the PDFs go next to their page. */
  let clientDir: string | undefined;

  return {
    name: "@giotti/cms",
    hooks: {
      "astro:config:setup": async ({ command, config: astro, injectRoute, addMiddleware, updateConfig, logger }) => {
        assertConfigPaths(config);
        const root = fileURLToPath(astro.root);
        const fromRoot = (path: string) => resolve(root, path);

        if (command === "build" && !astro.adapter) {
          throw new Error("@giotti/cms : un adapter (ex. @astrojs/vercel) est requis pour les routes d'administration.");
        }

        // Vercel builds see the same variables as the functions: a production deployment with a
        // missing or weak secret is refused. Local and preview builds only warn.
        if (command === "build") {
          try {
            await validateEnv(process.env, { dev: false });
          } catch (error) {
            if (!(error instanceof EnvError)) throw error;
            if (process.env.VERCEL_ENV === "production") throw error;
            logger.warn(`${error.message}\nL'admin répondra 503 tant que ces variables ne sont pas définies.`);
          }
        }

        injectRoute({ pattern: "/admin", entrypoint: route("admin.astro"), prerender: false });
        injectRoute({ pattern: "/admin/edit", entrypoint: route("admin/edit.astro"), prerender: false });
        injectRoute({ pattern: "/admin/canvas", entrypoint: route("admin/canvas.astro"), prerender: false });
        injectRoute({ pattern: "/auth/login", entrypoint: route("auth/login.astro"), prerender: false });
        injectRoute({ pattern: "/auth/logout", entrypoint: route("auth/logout.ts"), prerender: false });
        injectRoute({ pattern: "/api/cms/publish", entrypoint: route("api/publish.ts"), prerender: false });
        injectRoute({ pattern: "/api/cms/image", entrypoint: route("api/image.ts"), prerender: false });
        addMiddleware({ order: "pre", entrypoint: new URL("./middleware.ts", import.meta.url) });

        // Virtual modules: runtime config and the host's own blocks, layout and editor styles.
        const modules: Record<string, string> = {
          "virtual:giotti-cms/config": `export default ${JSON.stringify(config)};`,
          "virtual:giotti-cms/blocks": `export { default } from ${JSON.stringify(
            options.blocks ? fromRoot(options.blocks) : own("./blocks/defaults/index.ts"),
          )};`,
          "virtual:giotti-cms/data": options.data
            ? `export { default } from ${JSON.stringify(fromRoot(options.data))};`
            : "export default {};",
          "virtual:giotti-cms/frame": options.frame
            ? `export { default } from ${JSON.stringify(fromRoot(options.frame))};`
            : `export default function Frame({ children }) { return children; }`,
          "virtual:giotti-cms/layout": `export { default } from ${JSON.stringify(
            options.layout ? fromRoot(options.layout) : own("./routes/admin/BareLayout.astro"),
          )};`,
          "virtual:giotti-cms/editor-styles": options.editorStyles ? `import ${JSON.stringify(fromRoot(options.editorStyles))};` : "",
        };

        const hasReact = astro.integrations.some((i) => i.name === "@astrojs/react");
        updateConfig({
          // Blocks are React components: add the renderer unless the site already did.
          integrations: hasReact ? [] : [react()],
          vite: {
            plugins: [
              {
                name: "giotti-cms:virtual",
                resolveId: (id) => (Object.hasOwn(modules, id) ? `\0${id}` : undefined),
                load: (id) => (id.startsWith("\0virtual:giotti-cms/") ? modules[id.slice(1)] : undefined),
              },
            ],
          },
        });
      },

      "astro:config:done": ({ config: astro, buildOutput }) => {
        clientDir = fileURLToPath(buildOutput === "static" ? astro.outDir : astro.build.client);
      },

      // En dev, /page/Nom.pdf est imprimé à la volée (au build, les PDF sont écrits à côté des pages).
      "astro:server:setup": ({ server, logger }) => {
        if (!options.pdf || (Array.isArray(options.pdf) && !options.pdf.length)) return;
        const origin = () => {
          const address = server.httpServer?.address();
          return address && typeof address === "object" ? `http://localhost:${address.port}` : null;
        };
        server.middlewares.use(devPdfMiddleware(origin, logger));
      },

      // Runs before the Vercel adapter copies the client build to .vercel/output/static (its copy
      // step is an integration it adds after the site's ones), so the PDFs are published with it.
      "astro:build:done": async ({ logger }) => {
        if (!options.pdf || (Array.isArray(options.pdf) && !options.pdf.length) || !clientDir) return;
        await buildPdfs(options.pdf, clientDir, logger);
      },
    },
  };
}
