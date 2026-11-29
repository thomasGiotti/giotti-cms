import { randomBytes } from "node:crypto";
import { hashPassword, parseHash, verifyPassword } from "../auth/password.ts";

export type RawEnv = Record<string, string | undefined>;

export type GithubTarget = { token: string; repo: string; branch: string };

export type CmsEnv = {
  adminUser: string;
  adminPasswordHash: string;
  sessionSecret: string;
  /** null = dev without GitHub: writes go to the local working tree. */
  github: GithubTarget | null;
  /** true when the admin/admin development fallback is active. */
  devDefaults: boolean;
  /** DeepL key for the automatic translation (optional: without it, translations are by hand only). */
  deeplKey: string | null;
};

/** Optional variables: the CMS runs without them, with fewer features. */
export const OPTIONAL_ENV_VARS = ["DEEPL_API_KEY"] as const;

export const ENV_VARS = [
  "ADMIN_USER",
  "ADMIN_PASSWORD_HASH",
  "SESSION_SECRET",
  "GITHUB_TOKEN",
  "GITHUB_REPO",
  "CMS_BRANCH",
] as const;

/** Values that must never protect a production admin. */
export const WEAK_VALUES = [
  "admin", "administrator", "password", "motdepasse", "changeme", "secret",
  "1234", "12345", "123456", "12345678", "123456789", "azerty", "qwerty", "root", "test",
];

const MIN_SECRET_LENGTH = 32;

export class EnvError extends Error {
  constructor(readonly problems: string[]) {
    // Problems name variables and rules only, never values.
    super(`Configuration CMS invalide :\n- ${problems.join("\n- ")}`);
    this.name = "EnvError";
  }
}

function isWeakSecret(secret: string) {
  const lower = secret.toLowerCase();
  return (
    secret.length < MIN_SECRET_LENGTH ||
    new Set(secret).size < 10 ||
    WEAK_VALUES.some((w) => lower === w || lower.replaceAll(w, "").length < 8)
  );
}

async function hashesWeakPassword(hash: string) {
  for (const weak of WEAK_VALUES) {
    if (await verifyPassword(weak, hash)) return true;
  }
  return false;
}

/**
 * Validates the CMS environment. In production every variable is mandatory and weak values are
 * rejected; in development missing credentials fall back to admin/admin and local file writes.
 */
export async function validateEnv(raw: RawEnv, { dev }: { dev: boolean }): Promise<CmsEnv> {
  const get = (name: (typeof ENV_VARS)[number]) => raw[name]?.trim() || undefined;
  const problems: string[] = [];

  if (!dev) {
    for (const name of ENV_VARS) if (!get(name)) problems.push(`${name} est manquante`);
  }

  const adminUser = get("ADMIN_USER") ?? (dev ? "admin" : "");
  if (adminUser && !/^[\w.@-]{1,64}$/.test(adminUser)) {
    problems.push("ADMIN_USER doit faire 1 à 64 caractères (lettres, chiffres, . _ @ -)");
  }

  let adminPasswordHash = get("ADMIN_PASSWORD_HASH") ?? "";
  let devDefaults = false;
  if (adminPasswordHash) {
    if (!parseHash(adminPasswordHash)) {
      problems.push("ADMIN_PASSWORD_HASH n'est pas un hash scrypt valide (utilisez npm run cms:hash)");
    } else if (!dev && (await hashesWeakPassword(adminPasswordHash))) {
      problems.push("ADMIN_PASSWORD_HASH correspond à un mot de passe trop faible");
    }
  } else if (dev) {
    adminPasswordHash = await hashPassword("admin");
    devDefaults = true;
  }

  let sessionSecret = get("SESSION_SECRET") ?? "";
  if (sessionSecret) {
    if (!dev && isWeakSecret(sessionSecret)) {
      problems.push(`SESSION_SECRET doit faire au moins ${MIN_SECRET_LENGTH} caractères aléatoires`);
    } else if (sessionSecret.length < MIN_SECRET_LENGTH) {
      problems.push(`SESSION_SECRET doit faire au moins ${MIN_SECRET_LENGTH} caractères`);
    }
  } else if (dev) {
    // Regenerated on each dev server start: sessions do not survive a restart.
    sessionSecret = randomBytes(32).toString("base64url");
  }

  const token = get("GITHUB_TOKEN");
  const repo = get("GITHUB_REPO");
  const branch = get("CMS_BRANCH") ?? (dev ? "main" : undefined);
  if (token && !/^github_pat_\w{20,}$/.test(token)) {
    problems.push("GITHUB_TOKEN doit être un token fine-grained (github_pat_…)");
  }
  if (repo && !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) {
    problems.push("GITHUB_REPO doit être au format proprietaire/depot");
  }
  if (branch && (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch.includes(".."))) {
    problems.push("CMS_BRANCH n'est pas un nom de branche valide");
  }
  if (dev && Boolean(token) !== Boolean(repo)) {
    problems.push("GITHUB_TOKEN et GITHUB_REPO doivent être définies ensemble");
  }

  const deeplKey = raw.DEEPL_API_KEY?.trim() || null;
  if (deeplKey && !/^[\w-]{20,100}(?::fx)?$/.test(deeplKey)) problems.push("DEEPL_API_KEY n'a pas le format d'une clé DeepL");

  if (problems.length) throw new EnvError(problems);

  return {
    adminUser,
    adminPasswordHash,
    sessionSecret,
    github: token && repo && branch ? { token, repo, branch } : null,
    devDefaults,
    deeplKey,
  };
}
