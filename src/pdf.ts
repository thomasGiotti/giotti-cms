import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AstroIntegrationLogger } from "astro";
import type { Browser } from "puppeteer-core";

/*
 * PDF de pages du site, imprimés par Chrome à la fin du build (option `pdf` de giottiCms).
 *
 * Pages : une liste (`pdf: ["/plaquette"]`), ou `pdf: true` pour toutes les pages construites qui
 * portent la balise ci-dessous (utile quand elles sont générées depuis des données).
 *
 * Contrat d'une page imprimée (prérendue) :
 * - <meta name="giotti:pdf" content="Nom.pdf"> : le PDF est écrit à côté de la page,
 *   ex. /plaquette → /plaquette/Nom.pdf. Le format de page vient de son CSS (@page).
 * - document.documentElement.dataset.pdfError, posé par la page une fois les polices chargées :
 *   s'il n'est pas vide, le build échoue avec ce message (ex. un volet qui déborde).
 *
 * Chrome : @sparticuz/chromium sur Vercel (Amazon Linux 2023), sinon CHROME_PATH ou le Chrome
 * installé. Sans Chrome hors de Vercel, le PDF est sauté avec un avertissement ; sur Vercel, le
 * build échoue : le site ne doit pas être publié avec un PDF manquant ou périmé.
 *
 * Imports statiques : la config Astro est chargée par Vite, dont le chargeur est fermé quand
 * astro:build:done s'exécute (un import() dynamique y échoue).
 */

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json",
};

/** Petit serveur statique sur le dossier du build : les pages y trouvent leurs /_astro/… */
function serve(root: string): Promise<{ server: Server; origin: string }> {
  const dir = normalize(root).replace(/[\\/]+$/, "");
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      let file = normalize(join(dir, path));
      if (file !== dir && !file.startsWith(dir + sep)) throw new Error("hors du build");
      if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, "index.html");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      ok({ server, origin: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}` });
    }),
  );
}

const LOCAL_CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

async function launchOptions(): Promise<{ executablePath: string; args: string[]; headless: "shell" | true } | null> {
  if (process.env.VERCEL) {
    return { executablePath: await chromium.executablePath(), args: chromium.args, headless: "shell" };
  }
  const path = process.env.CHROME_PATH ?? LOCAL_CHROMES.find((p) => existsSync(p));
  return path ? { executablePath: path, args: [], headless: true } : null;
}

const MAX_PDF_PAGES = 10;
const PDF_META = /<meta\s+name="giotti:pdf"/;

/** Every built page that asks for a PDF (option `pdf: true`), as /path. */
async function findPdfPages(clientDir: string): Promise<string[]> {
  const files = await readdir(clientDir, { recursive: true });
  const pages: string[] = [];
  for (const file of files) {
    if (!file.endsWith(".html")) continue;
    if (!PDF_META.test(await readFile(join(clientDir, file), "utf8"))) continue;
    const dir = file.replace(/(^|[\\/])index\.html$/, "").replace(/\.html$/, "");
    pages.push("/" + dir.split(sep).join("/"));
  }
  return pages.sort();
}

const PDF_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.pdf$/;

/** Prints one page served at origin + page. null if the page does not exist. */
async function printPage(browser: Browser, origin: string, page: string): Promise<{ name: string; pdf: Uint8Array; pageCount: number } | null> {
  const tab = await browser.newPage();
  try {
    const response = await tab.goto(origin + page, { waitUntil: "load" });
    if (!response?.ok()) return null;

    const { name, error } = await tab.evaluate(async () => {
      await document.fonts.ready;
      // Laisse passer les scripts de la page qui attendent aussi les polices.
      await new Promise((r) => setTimeout(r, 50));
      return {
        name: document.querySelector<HTMLMetaElement>('meta[name="giotti:pdf"]')?.content ?? "",
        error: document.documentElement.dataset.pdfError ?? "",
      };
    });
    if (error) throw new Error(`PDF de ${page} refusé : ${error}`);
    if (!PDF_NAME.test(name)) throw new Error(`PDF : <meta name="giotti:pdf"> absent ou invalide sur ${page} (« ${name} »)`);

    const pdf = await tab.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 60_000 });
    const pageCount = (Buffer.from(pdf).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    if (pageCount > MAX_PDF_PAGES) throw new Error(`PDF de ${page} : ${pageCount} pages, la mise en page déborde`);
    return { name, pdf, pageCount };
  } finally {
    await tab.close();
  }
}

export async function buildPdfs(option: string[] | true, clientDir: string, logger: AstroIntegrationLogger): Promise<void> {
  const pages = option === true ? await findPdfPages(clientDir) : option;
  if (!pages.length) return;
  const launch = await launchOptions();
  if (!launch) {
    logger.warn(`PDF non générés (${pages.join(", ")}) : Chrome introuvable. Définissez CHROME_PATH pour les produire en local.`);
    return;
  }

  const { server, origin } = await serve(clientDir);
  const browser = await puppeteer.launch(launch);
  try {
    for (const page of pages) {
      const printed = await printPage(browser, origin, page);
      if (!printed) throw new Error(`PDF : la page ${page} est introuvable dans le build (doit être prérendue)`);
      const dir = join(clientDir, page);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, printed.name), printed.pdf);
      logger.info(`PDF ${join(page, printed.name)} (${printed.pageCount} pages, ${Math.round(printed.pdf.length / 1024)} ko)`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

/**
 * En développement, les PDF n'existent pas encore (ils sont imprimés au build) : une requête
 * /page/Nom.pdf imprime la page /page à la volée, si elle porte <meta name="giotti:pdf" content="Nom.pdf">.
 * Sinon la requête suit son cours (404 habituel).
 */
export function devPdfMiddleware(origin: () => string | null, logger: AstroIntegrationLogger) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const match = /^(.*)\/([^/]+\.pdf)$/.exec(path);
    const base = origin();
    if (req.method !== "GET" || !match || !PDF_NAME.test(match[2]) || !base) return next();
    const launch = await launchOptions();
    if (!launch) {
      logger.warn(`PDF ${path} : Chrome introuvable. Définissez CHROME_PATH pour les produire en local.`);
      return next();
    }
    const browser = await puppeteer.launch(launch);
    try {
      const printed = await printPage(browser, base, match[1] || "/").catch((error: Error) => {
        // Pas une page à imprimer (meta absente) : rien à voir ici.
        if (/absent ou invalide/.test(error.message)) return null;
        throw error;
      });
      if (!printed || printed.name !== match[2]) return next();
      res.writeHead(200, { "content-type": "application/pdf", "cache-control": "no-store" }).end(Buffer.from(printed.pdf));
    } catch (error) {
      logger.error((error as Error).message);
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end((error as Error).message);
    } finally {
      await browser.close();
    }
  };
}
