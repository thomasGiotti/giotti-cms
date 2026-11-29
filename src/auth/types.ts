/**
 * Authentication contract. Every CMS route goes through `requireAdmin()`, which only talks to an
 * AuthProvider. To switch to OAuth (or anything else), write another provider and return it from
 * `getAuthProvider()` in auth/index.ts; nothing else in the CMS has to change.
 */

/** Subset of AstroCookies used by the CMS, so providers can be tested without Astro. */
export type CookieJar = {
  get(name: string): { value: string } | undefined;
  set(name: string, value: string, options: CookieOptions): void;
  /** Same attributes as set(): a browser ignores a __Host- cookie (even a deletion) sent without Secure. */
  delete(name: string, options: Omit<CookieOptions, "maxAge">): void;
};

export type CookieOptions = {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "strict" | "lax";
  path: string;
  maxAge?: number;
};

/** What CMS routes need from Astro's APIContext. */
export type AuthContext = {
  request: Request;
  url: URL;
  cookies: CookieJar;
  clientAddress?: string;
};

export type AdminSession = {
  user: string;
  /** Sent back by the editor in the x-csrf-token header on every write. */
  csrfToken: string;
  expiresAt: number;
};

export type LoginResult =
  | { ok: true; session: AdminSession }
  | { ok: false; reason: "invalid" | "rate-limited" | "csrf" };

export interface AuthProvider {
  /** Returns the signed-in admin, or null when absent, expired or tampered with. */
  getSession(context: AuthContext): Promise<AdminSession | null>;
  /** Handles the login form POST. Providers without a form (OAuth) may redirect instead. */
  login(context: AuthContext, form: FormData): Promise<LoginResult>;
  /** Issues the anti-CSRF token embedded in the login form. */
  loginToken(context: AuthContext): Promise<string>;
  logout(context: AuthContext): Promise<void>;
}
