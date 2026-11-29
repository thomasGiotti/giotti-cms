import { beforeAll, describe, expect, it } from "vitest";
import { createCredentialsProvider, FAILED_LOGIN_DELAY_MS, SESSION_TTL_SECONDS } from "../src/auth/credentials.ts";
import { hashPassword } from "../src/auth/password.ts";
import type { CmsEnv } from "../src/server/env.ts";
import { context, MemoryCookies, testEnv } from "./helpers.ts";

let env: CmsEnv;
beforeAll(async () => {
  env = testEnv({ adminPasswordHash: await hashPassword("vigne-Tauriac-2026!") });
});

function setup(overrides: { dev?: boolean; env?: Partial<CmsEnv> } = {}) {
  let clock = Date.now();
  const slept: number[] = [];
  const provider = createCredentialsProvider({
    getEnv: async () => ({ ...env, ...overrides.env }),
    dev: overrides.dev ?? false,
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
  });
  return { provider, slept, advance: (ms: number) => (clock += ms) };
}

async function attempt(provider: ReturnType<typeof setup>["provider"], username: string, password: string, ctx = context()) {
  const csrf = await provider.loginToken(ctx);
  const form = new FormData();
  form.set("username", username);
  form.set("password", password);
  form.set("csrf", csrf);
  return { result: await provider.login(ctx, form), ctx };
}

describe("login identifiant + mot de passe", () => {
  it("ouvre une session avec les bons identifiants", async () => {
    const { provider } = setup();
    const { result, ctx } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    expect(result.ok).toBe(true);
    const cookie = ctx.cookies.values.get("__Host-giotti_session");
    expect(cookie?.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: SESSION_TTL_SECONDS });
    expect(await provider.getSession(ctx)).toMatchObject({ user: "giotti" });
  });

  it("répond pareil et avec le même délai, que l'identifiant ou le mot de passe soit faux", async () => {
    const { provider, slept } = setup();
    const wrongUser = await attempt(provider, "inconnu", "vigne-Tauriac-2026!");
    const wrongPassword = await attempt(provider, "giotti", "mauvais");
    expect(wrongUser.result).toEqual({ ok: false, reason: "invalid" });
    expect(wrongPassword.result).toEqual(wrongUser.result);
    expect(slept).toHaveLength(2);
    // Each failure is padded up to the same fixed delay.
    expect(slept).toEqual([FAILED_LOGIN_DELAY_MS, FAILED_LOGIN_DELAY_MS]);
    expect(wrongUser.ctx.cookies.get("__Host-giotti_session")).toBeUndefined();
  });

  it("refuse un formulaire sans jeton CSRF valide", async () => {
    const { provider } = setup();
    const ctx = context();
    await provider.loginToken(ctx);
    const form = new FormData();
    form.set("username", "giotti");
    form.set("password", "vigne-Tauriac-2026!");
    form.set("csrf", "forged");
    expect(await provider.login(ctx, form)).toEqual({ ok: false, reason: "csrf" });
  });

  it("refuse un jeton CSRF rejoué depuis un autre navigateur", async () => {
    const { provider } = setup();
    const victim = context();
    const token = await provider.loginToken(victim);
    const attacker = context(new MemoryCookies());
    const form = new FormData();
    form.set("username", "giotti");
    form.set("password", "vigne-Tauriac-2026!");
    form.set("csrf", token);
    expect((await provider.login(attacker, form)).ok).toBe(false);
  });

  it("limite les tentatives par IP", async () => {
    const { provider } = setup();
    for (let i = 0; i < 10; i++) await attempt(provider, "giotti", `faux-${i}`);
    const { result } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    expect(result).toEqual({ ok: false, reason: "rate-limited" });
  });

  it("n'accepte admin/admin que sur localhost", async () => {
    const devEnv = { adminUser: "admin", adminPasswordHash: await hashPassword("admin"), devDefaults: true };
    const { provider } = setup({ dev: true, env: devEnv });
    expect((await attempt(provider, "admin", "admin")).result.ok).toBe(true);
    const tunnel = context(new MemoryCookies(), "https://abc.ngrok-free.app/auth/login");
    expect((await attempt(provider, "admin", "admin", tunnel)).result).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("session", () => {
  it("expire après la durée prévue", async () => {
    const { provider, advance } = setup();
    const { ctx } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    advance(SESSION_TTL_SECONDS * 1000 + 1);
    expect(await provider.getSession(ctx)).toBeNull();
  });

  it("rejette un cookie modifié", async () => {
    const { provider } = setup();
    const { ctx } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    const cookie = ctx.cookies.values.get("__Host-giotti_session")!;
    cookie.value = cookie.value.slice(0, -4) + "AAAA";
    expect(await provider.getSession(ctx)).toBeNull();
  });

  it("rejette une session signée avec un autre secret", async () => {
    const { provider } = setup();
    const { ctx } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    const other = setup({ env: { sessionSecret: "Another-Very-Long-Secret-Value-9876543210" } }).provider;
    expect(await other.getSession(ctx)).toBeNull();
  });

  it("se termine au logout", async () => {
    const { provider } = setup();
    const { ctx } = await attempt(provider, "giotti", "vigne-Tauriac-2026!");
    await provider.logout(ctx);
    expect(await provider.getSession(ctx)).toBeNull();
    // Without Secure, the browser drops the deletion of a __Host- cookie and the session survives.
    expect(ctx.cookies.deleted.get("__Host-giotti_session")).toMatchObject({ secure: true, path: "/" });
  });
});
