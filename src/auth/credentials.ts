import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sealData, unsealData } from "iron-session";
import type { CmsEnv } from "../server/env.ts";
import { RateLimiter } from "../server/rate-limit.ts";
import { verifyPassword } from "./password.ts";
import type { AdminSession, AuthContext, AuthProvider, CookieOptions, LoginResult } from "./types.ts";

/** Username + scrypt password, session in an iron-session sealed cookie. No database. */

export const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_TOKEN_TTL_SECONDS = 30 * 60;
/** Every failed login takes at least this long, whatever went wrong. */
export const FAILED_LOGIN_DELAY_MS = 1000;

type SessionData = { user: string; csrf: string; exp: number };

export type CredentialsOptions = {
  getEnv: () => Promise<CmsEnv>;
  dev: boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export function safeEqual(a: string, b: string) {
  // Hashing first gives equal lengths, so timingSafeEqual never short-circuits on length.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function createCredentialsProvider(options: CredentialsOptions): AuthProvider {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const loginByIp = new RateLimiter(10, 15 * 60 * 1000);
  const loginByUser = new RateLimiter(30, 15 * 60 * 1000);

  // __Host- forces Secure, Path=/ and no Domain. Plain http://localhost needs a non-prefixed name.
  const sessionCookie = options.dev ? "giotti_session" : "__Host-giotti_session";
  const loginCookie = options.dev ? "giotti_login" : "__Host-giotti_login";
  const baseCookieOptions = { httpOnly: true, secure: !options.dev, sameSite: "strict", path: "/" } as const;
  const cookieOptions = (maxAge: number): CookieOptions => ({ ...baseCookieOptions, maxAge });

  async function readSession(context: AuthContext): Promise<AdminSession | null> {
    const raw = context.cookies.get(sessionCookie)?.value;
    if (!raw) return null;
    const env = await options.getEnv();
    const data = await unsealData<Partial<SessionData>>(raw, {
      password: env.sessionSecret,
      ttl: SESSION_TTL_SECONDS,
    });
    // unsealData resolves to {} on tampering or expiry; exp is checked again with our own clock.
    if (typeof data.user !== "string" || typeof data.csrf !== "string" || typeof data.exp !== "number") {
      return null;
    }
    if (data.exp <= now() || !safeEqual(data.user, env.adminUser)) return null;
    return { user: data.user, csrfToken: data.csrf, expiresAt: data.exp };
  }

  return {
    getSession: readSession,

    async loginToken(context) {
      const env = await options.getEnv();
      const token = randomBytes(32).toString("base64url");
      const sealed = await sealData({ token }, { password: env.sessionSecret, ttl: LOGIN_TOKEN_TTL_SECONDS });
      context.cookies.set(loginCookie, sealed, cookieOptions(LOGIN_TOKEN_TTL_SECONDS));
      return token;
    },

    async login(context, form): Promise<LoginResult> {
      const started = now();
      const fail = async (reason: "invalid" | "rate-limited" | "csrf"): Promise<LoginResult> => {
        const elapsed = now() - started;
        if (elapsed < FAILED_LOGIN_DELAY_MS) await sleep(FAILED_LOGIN_DELAY_MS - elapsed);
        return { ok: false, reason };
      };

      const env = await options.getEnv();
      const user = String(form.get("username") ?? "").slice(0, 128);
      const password = String(form.get("password") ?? "").slice(0, 1024);
      const formToken = String(form.get("csrf") ?? "");

      // Login CSRF: the form token must match the sealed cookie set when the form was served.
      const sealedToken = context.cookies.get(loginCookie)?.value;
      context.cookies.delete(loginCookie, baseCookieOptions);
      const expected = sealedToken
        ? (await unsealData<{ token?: string }>(sealedToken, {
            password: env.sessionSecret,
            ttl: LOGIN_TOKEN_TTL_SECONDS,
          })).token
        : undefined;
      if (!expected || !formToken || !safeEqual(expected, formToken)) return fail("csrf");

      const ip = context.clientAddress ?? "unknown";
      if (!loginByIp.take(`ip:${ip}`) || !loginByUser.take(`user:${user.toLowerCase()}`)) {
        return fail("rate-limited");
      }

      // The admin/admin fallback only ever answers on localhost (never through a tunnel).
      if (env.devDefaults && !LOCAL_HOSTS.has(context.url.hostname)) return fail("invalid");

      // Always run scrypt, even for an unknown user, so timing does not reveal valid usernames.
      const userOk = safeEqual(user, env.adminUser);
      const passwordOk = await verifyPassword(password, env.adminPasswordHash);
      if (!userOk || !passwordOk) return fail("invalid");

      loginByIp.reset(`ip:${ip}`);
      const session: SessionData = {
        user: env.adminUser,
        csrf: randomBytes(32).toString("base64url"),
        exp: now() + SESSION_TTL_SECONDS * 1000,
      };
      const sealed = await sealData(session, { password: env.sessionSecret, ttl: SESSION_TTL_SECONDS });
      context.cookies.set(sessionCookie, sealed, cookieOptions(SESSION_TTL_SECONDS));
      return { ok: true, session: { user: session.user, csrfToken: session.csrf, expiresAt: session.exp } };
    },

    async logout(context) {
      // Sessions are stateless: logout clears the cookie. Rotating SESSION_SECRET revokes them all.
      context.cookies.delete(sessionCookie, baseCookieOptions);
    },
  };
}
