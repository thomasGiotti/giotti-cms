import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src/auth/password.ts";
import { EnvError, validateEnv } from "../src/server/env.ts";
import { strongSecret } from "./helpers.ts";

let strongHash: string;
let weakHash: string;

beforeAll(async () => {
  strongHash = await hashPassword("vigne-Tauriac-2026!");
  weakHash = await hashPassword("admin");
});

const prod = () => ({
  ADMIN_USER: "giotti",
  ADMIN_PASSWORD_HASH: strongHash,
  SESSION_SECRET: strongSecret,
  GITHUB_TOKEN: "github_pat_11ABCDEFG0123456789_abcdefghijklmnop",
  GITHUB_REPO: "giotti-studio/kalon-nodoz",
  CMS_BRANCH: "main",
});

async function problems(raw: Record<string, string | undefined>, dev = false) {
  try {
    await validateEnv(raw, { dev });
  } catch (error) {
    if (error instanceof EnvError) return error.problems.join("\n");
    throw error;
  }
  return "";
}

describe("démarrage en production", () => {
  it("accepte une configuration complète et forte", async () => {
    const env = await validateEnv(prod(), { dev: false });
    expect(env.devDefaults).toBe(false);
    expect(env.github).toEqual({ token: prod().GITHUB_TOKEN, repo: "giotti-studio/kalon-nodoz", branch: "main" });
  });

  it.each(["ADMIN_USER", "ADMIN_PASSWORD_HASH", "SESSION_SECRET", "GITHUB_TOKEN", "GITHUB_REPO", "CMS_BRANCH"])(
    "refuse de démarrer sans %s",
    async (name) => {
      expect(await problems({ ...prod(), [name]: undefined })).toContain(`${name} est manquante`);
    },
  );

  it("refuse un hash qui correspond à un mot de passe faible connu", async () => {
    expect(await problems({ ...prod(), ADMIN_PASSWORD_HASH: weakHash })).toContain("trop faible");
  });

  it("refuse un mot de passe en clair à la place du hash", async () => {
    expect(await problems({ ...prod(), ADMIN_PASSWORD_HASH: "admin" })).toContain("hash scrypt valide");
  });

  it.each([
    ["trop court", "short-secret"],
    ["valeur faible répétée", "passwordpasswordpasswordpassword"],
    ["peu de caractères distincts", "abababababababababababababababab"],
    ["admin", "admin"],
  ])("refuse un SESSION_SECRET %s", async (_, secret) => {
    expect(await problems({ ...prod(), SESSION_SECRET: secret })).toContain("SESSION_SECRET");
  });

  it("refuse un token GitHub classique (non fine-grained)", async () => {
    expect(await problems({ ...prod(), GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" })).toContain("fine-grained");
  });

  it("refuse un dépôt ou une branche mal formés", async () => {
    expect(await problems({ ...prod(), GITHUB_REPO: "../evil" })).toContain("GITHUB_REPO");
    expect(await problems({ ...prod(), CMS_BRANCH: "main..x" })).toContain("CMS_BRANCH");
  });

  it("ne divulgue jamais les valeurs dans le message d'erreur", async () => {
    const message = await problems({ ...prod(), ADMIN_PASSWORD_HASH: weakHash, SESSION_SECRET: "admin" });
    expect(message).not.toContain(weakHash);
    expect(message).not.toMatch(/: admin\b/);
  });
});

describe("développement", () => {
  it("utilise admin/admin et l'écriture locale quand rien n'est défini", async () => {
    const env = await validateEnv({}, { dev: true });
    expect(env.devDefaults).toBe(true);
    expect(env.adminUser).toBe("admin");
    expect(await verifyPassword("admin", env.adminPasswordHash)).toBe(true);
    expect(env.sessionSecret.length).toBeGreaterThanOrEqual(32);
    expect(env.github).toBeNull();
  });

  it("n'active pas les identifiants par défaut si un hash est fourni", async () => {
    const env = await validateEnv({ ADMIN_PASSWORD_HASH: strongHash }, { dev: true });
    expect(env.devDefaults).toBe(false);
  });
});
