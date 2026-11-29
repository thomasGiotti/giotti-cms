import { describe, expect, it } from "vitest";
import { assertCsrfToken, assertSameOrigin, errorResponse, HttpError, readForm, readJson } from "../src/server/http.ts";
import { isCmsPath, securityHeaders } from "../src/server/headers.ts";

const url = new URL("https://kalon-nodoz.fr/api/cms/field");
const post = (headers: Record<string, string>, body = "{}") => new Request(url, { method: "POST", headers, body });

describe("CSRF", () => {
  it.each([
    ["Sec-Fetch-Site cross-site", { "sec-fetch-site": "cross-site", origin: "https://kalon-nodoz.fr" }],
    ["Sec-Fetch-Site same-site (sous-domaine)", { "sec-fetch-site": "same-site" }],
    ["Origin étranger", { origin: "https://evil.example" }],
    ["Origin qui ne fait que commencer par le domaine", { origin: "https://kalon-nodoz.fr.evil.example" }],
    ["Origin illisible", { origin: "null" }],
    ["aucun en-tête d'origine", {}],
  ])("refuse une écriture : %s", (_, headers) => {
    expect(() => assertSameOrigin(post(headers), url)).toThrow(HttpError);
  });

  it("accepte une requête de la même origine", () => {
    expect(() => assertSameOrigin(post({ "sec-fetch-site": "same-origin" }), url)).not.toThrow();
    expect(() => assertSameOrigin(post({ origin: "https://kalon-nodoz.fr" }), url)).not.toThrow();
  });

  it("accepte la même origine derrière un tunnel (le serveur se voit en http)", () => {
    const tunnel = new URL("http://abcd.ngrok-free.app/auth/login");
    expect(() => assertSameOrigin(post({ origin: "https://abcd.ngrok-free.app" }), tunnel)).not.toThrow();
  });

  it("ne bloque pas les lectures", () => {
    expect(() => assertSameOrigin(new Request(url), url)).not.toThrow();
  });

  it("exige le jeton de session dans x-csrf-token", () => {
    expect(() => assertCsrfToken(post({}), "secret-token")).toThrow(HttpError);
    expect(() => assertCsrfToken(post({ "x-csrf-token": "autre" }), "secret-token")).toThrow(HttpError);
    expect(() => assertCsrfToken(post({ "x-csrf-token": "secret-token" }), "secret-token")).not.toThrow();
  });
});

describe("corps JSON", () => {
  it("refuse un autre type de contenu (formulaire inter-site)", async () => {
    await expect(readJson(post({ "content-type": "text/plain" }))).rejects.toMatchObject({ status: 415 });
    await expect(readJson(post({ "content-type": "application/x-www-form-urlencoded" }))).rejects.toMatchObject({ status: 415 });
  });

  it("refuse un corps trop gros", async () => {
    await expect(readJson(post({ "content-type": "application/json" }, `"${"x".repeat(2000)}"`), 1000)).rejects.toMatchObject({ status: 413 });
  });

  it("refuse un JSON invalide", async () => {
    await expect(readJson(post({ "content-type": "application/json" }, "{"))).rejects.toMatchObject({ status: 400 });
  });
});

describe("erreurs", () => {
  it("ne divulgue pas le détail d'une erreur interne", async () => {
    const original = console.error;
    console.error = () => {};
    const res = errorResponse(new Error("GitHub token github_pat_xxx refusé sur /repos/x"));
    console.error = original;
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Erreur interne" });
  });
});

describe("en-têtes", () => {
  it("pose une CSP stricte et les protections anti-iframe en production", () => {
    const h = securityHeaders("abc", false);
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).toContain("script-src 'self' 'nonce-abc'");
    expect(h["content-security-policy"]).not.toContain("unsafe-inline");
    expect(h).toMatchObject({ "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" });
  });

  it("ne s'applique qu'aux routes du CMS", () => {
    expect(["/admin", "/admin/edit/domaine", "/auth/login", "/api/cms/field"].every(isCmsPath)).toBe(true);
    expect(["/", "/domaine", "/administration", "/api/other", "/authors"].some(isCmsPath)).toBe(false);
  });
});

describe("formulaire multipart", () => {
  const form = () => {
    const data = new FormData();
    data.append("page", "domaine");
    data.append("image:x", new Blob([new Uint8Array(2000)]), "x.png");
    return new Request("http://localhost/api", { method: "POST", body: data });
  };

  it("lit un formulaire sous la limite", async () => {
    const parsed = await readForm(form(), 10_000);
    expect(parsed.get("page")).toBe("domaine");
  });

  it("refuse un corps trop gros, même sans Content-Length", async () => {
    await expect(readForm(form(), 1000)).rejects.toMatchObject({ status: 413 });
  });

  it("refuse un autre type de contenu", async () => {
    const request = new Request("http://localhost/api", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    await expect(readForm(request, 1000)).rejects.toMatchObject({ status: 415 });
  });
});
