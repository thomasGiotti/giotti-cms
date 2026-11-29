# Remplacer la connexion par mot de passe par OAuth

Toutes les routes du CMS passent par `requireAdmin()` (`src/auth/index.ts`), qui ne connaît qu'une interface : `AuthProvider` (`src/auth/types.ts`).

Pour changer de mode de connexion, on écrit un nouveau provider et on change **une ligne** dans `getAuthProvider()`. Le reste ne bouge pas : routes, CSRF des écritures, éditeur, publication.

```ts
interface AuthProvider {
  getSession(context): Promise<AdminSession | null>; // { user, csrfToken, expiresAt }
  login(context, form): Promise<LoginResult>;         // formulaire POST /auth/login
  loginToken(context): Promise<string>;               // jeton anti-CSRF du formulaire
  logout(context): Promise<void>;
}
```

Le provider doit remplir deux conditions :
- `getSession` renvoie `null` dès que quelque chose cloche : cookie absent, expiré, falsifié, ou utilisateur qui n'est plus autorisé.
- La session porte un `csrfToken` aléatoire par session. L'éditeur le renvoie dans `x-csrf-token` à chaque publication.

Ce guide prend l'exemple de **GitHub OAuth** : c'est le plus simple, puisque le dépôt est déjà sur GitHub et qu'aucune dépendance n'est nécessaire. Le principe est le même pour Google ou un autre fournisseur OpenID Connect ([§ 6](#6-autres-fournisseurs)).

> Alternative sans code : si le domaine passe par Cloudflare, **Cloudflare Access** (gratuit jusqu'à 50 utilisateurs) peut protéger `/admin*`, `/auth/*` et `/api/cms/*` en amont. Le mot de passe du CMS devient alors une deuxième barrière.

## 1. Créer l'application OAuth GitHub

Allez dans GitHub → *Settings* → *Developer settings* → **OAuth Apps** → *New OAuth App*, puis remplissez :

- **Homepage URL** : `https://exemple.fr`
- **Authorization callback URL** : `https://exemple.fr/auth/github/callback`. GitHub refuse toute autre adresse de retour, ce qui protège contre un `Host` forgé.
- Créez l'application, puis cliquez sur **Generate a new client secret**.

Récupérez l'identifiant numérique de chaque personne autorisée :

```bash
curl -s https://api.github.com/users/<login> | grep '"id"'
```

On autorise des **identifiants numériques** et non des logins : un login peut être renommé, puis repris par quelqu'un d'autre.

Nouvelles variables d'environnement, à déclarer en *Sensitive* sur Vercel :

| Variable | Rôle |
| --- | --- |
| `GITHUB_OAUTH_CLIENT_ID` | Client ID de l'application OAuth. |
| `GITHUB_OAUTH_CLIENT_SECRET` | Client secret. **Ce n'est pas** le `GITHUB_TOKEN` de publication, qui reste inchangé. |
| `ADMIN_GITHUB_IDS` | Identifiants numériques autorisés, séparés par des virgules, ex. `1234567,7654321`. |

`ADMIN_USER` et `ADMIN_PASSWORD_HASH` deviennent inutiles.

## 2. Adapter `src/server/env.ts`

1. Dans `ENV_VARS`, remplacez `"ADMIN_USER"` et `"ADMIN_PASSWORD_HASH"` par les trois nouvelles variables. `runtime.ts` lit automatiquement tout ce qui figure dans cette liste.
2. Dans `validateEnv` :
   - supprimez les contrôles de l'identifiant et du hash ;
   - ajoutez la validation suivante ;
   - ajoutez `oauth` au type `CmsEnv` et à l'objet renvoyé.

   En production, une variable manquante continue de bloquer le build, et le CMS répond toujours 503.

```ts
const clientId = get("GITHUB_OAUTH_CLIENT_ID");
const clientSecret = get("GITHUB_OAUTH_CLIENT_SECRET");
const ids = (get("ADMIN_GITHUB_IDS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (ids.some((id) => !/^\d{1,12}$/.test(id))) problems.push("ADMIN_GITHUB_IDS doit lister des identifiants numériques");
if (!dev && !ids.length) problems.push("ADMIN_GITHUB_IDS est manquante");
// …
return { /* … */ oauth: clientId && clientSecret && ids.length ? { clientId, clientSecret, ids: new Set(ids) } : null };
```

3. Mettez à jour `tests/env.test.ts`.

## 3. Le provider : `src/auth/github.ts`

```ts
import { randomBytes } from "node:crypto";
import { sealData, unsealData } from "iron-session";
import type { CmsEnv } from "../server/env.ts";
import { safeEqual } from "./credentials.ts";
import type { AdminSession, AuthContext, AuthProvider, CookieOptions } from "./types.ts";

/** GitHub OAuth (no scope requested: only the public profile is read). Session in a sealed cookie. */

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const STATE_TTL_SECONDS = 10 * 60;

type SessionData = { user: string; id: string; csrf: string; exp: number };
type Options = { getEnv: () => Promise<CmsEnv>; dev: boolean };

export function createGitHubProvider({ getEnv, dev }: Options) {
  const sessionCookie = dev ? "giotti_session" : "__Host-giotti_session";
  const stateCookie = dev ? "giotti_oauth" : "__Host-giotti_oauth";
  const cookieOptions = (maxAge: number, sameSite: "strict" | "lax" = "strict"): CookieOptions => ({
    httpOnly: true,
    secure: !dev,
    sameSite,
    path: "/",
    maxAge,
  });
  // A deletion needs Secure too: the browser ignores a __Host- Set-Cookie without it.
  const deleteOptions = (sameSite: "strict" | "lax" = "strict") => ({ httpOnly: true, secure: !dev, sameSite, path: "/" });
  const callbackUrl = (context: AuthContext) => new URL("/auth/github/callback", context.url).href;

  async function oauthEnv() {
    const env = await getEnv();
    // Fails closed: the middleware turns this into a 503.
    if (!env.oauth) throw new Error("OAuth GitHub non configuré");
    return { ...env.oauth, sessionSecret: env.sessionSecret };
  }

  async function getSession(context: AuthContext): Promise<AdminSession | null> {
    const raw = context.cookies.get(sessionCookie)?.value;
    if (!raw) return null;
    const { sessionSecret, ids } = await oauthEnv();
    const data = await unsealData<Partial<SessionData>>(raw, { password: sessionSecret, ttl: SESSION_TTL_SECONDS });
    if (typeof data.user !== "string" || typeof data.id !== "string" || typeof data.csrf !== "string" || typeof data.exp !== "number") {
      return null;
    }
    // Checked on every request: removing an id from ADMIN_GITHUB_IDS revokes access at once.
    if (data.exp <= Date.now() || !ids.has(data.id)) return null;
    return { user: data.user, csrfToken: data.csrf, expiresAt: data.exp };
  }

  /** GET /auth/github: sends the browser to GitHub with a single-use state bound to this browser. */
  async function start(context: AuthContext, next: string): Promise<Response> {
    const { clientId, sessionSecret } = await oauthEnv();
    const state = randomBytes(32).toString("base64url");
    const sealed = await sealData({ state, next }, { password: sessionSecret, ttl: STATE_TTL_SECONDS });
    // Lax, not Strict: the cookie must come back on the top-level redirect from github.com.
    context.cookies.set(stateCookie, sealed, cookieOptions(STATE_TTL_SECONDS, "lax"));
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", callbackUrl(context));
    url.searchParams.set("state", state);
    url.searchParams.set("allow_signup", "false");
    return new Response(null, { status: 302, headers: { location: url.href } });
  }

  /** GET /auth/github/callback: checks the state, exchanges the code, opens a session for allowed ids. */
  async function callback(context: AuthContext): Promise<{ next: string } | null> {
    const { clientId, clientSecret, ids, sessionSecret } = await oauthEnv();
    const sealed = context.cookies.get(stateCookie)?.value;
    context.cookies.delete(stateCookie, deleteOptions("lax"));
    const saved = sealed
      ? await unsealData<{ state?: string; next?: string }>(sealed, { password: sessionSecret, ttl: STATE_TTL_SECONDS })
      : {};
    const state = context.url.searchParams.get("state") ?? "";
    const code = context.url.searchParams.get("code") ?? "";
    if (!saved.state || !state || !code || !safeEqual(saved.state, state)) return null;

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: callbackUrl(context) }),
    });
    const { access_token } = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
    if (!tokenRes.ok || !access_token) return null;

    const userRes = await fetch("https://api.github.com/user", {
      headers: { authorization: `Bearer ${access_token}`, accept: "application/vnd.github+json", "user-agent": "giotti-cms" },
    });
    const profile = (await userRes.json().catch(() => ({}))) as { id?: unknown; login?: unknown };
    // The GitHub access token is not kept: it was only needed to learn who signed in.
    if (!userRes.ok || typeof profile.id !== "number" || !ids.has(String(profile.id))) return null;

    const session: SessionData = {
      user: typeof profile.login === "string" ? profile.login : String(profile.id),
      id: String(profile.id),
      csrf: randomBytes(32).toString("base64url"),
      exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    };
    const value = await sealData(session, { password: sessionSecret, ttl: SESSION_TTL_SECONDS });
    context.cookies.set(sessionCookie, value, cookieOptions(SESSION_TTL_SECONDS));
    return { next: saved.next ?? "/admin" };
  }

  const provider: AuthProvider & { start: typeof start; callback: typeof callback } = {
    getSession,
    start,
    callback,
    // No password form any more: a POST on /auth/login always fails.
    login: async () => ({ ok: false, reason: "invalid" }),
    loginToken: async () => "",
    async logout(context) {
      context.cookies.delete(sessionCookie, deleteOptions());
    },
  };
  return provider;
}
```

Points de sécurité couverts :
- **Le `state`** est aléatoire, à usage unique, lié au navigateur par un cookie scellé et comparé en temps constant. Cela bloque le CSRF de connexion, qui consiste à connecter la victime au compte d'un attaquant.
- **L'autorisation** se fait sur l'identifiant numérique, revérifiée à chaque requête.
- **Aucun scope GitHub n'est demandé**, et le token GitHub de la personne n'est pas conservé.
- **Toute erreur produit la même réponse générique.**

## 4. Brancher le provider

**`src/auth/index.ts`** : c'est la ligne à changer.

```ts
import { createGitHubProvider } from "./github.ts";

const github = createGitHubProvider({ getEnv, dev });
export const githubAuth = github;

export function getAuthProvider(): AuthProvider {
  return github;
}
```

**`src/routes/auth/github.ts`** (nouveau) :

```ts
import type { APIRoute } from "astro";
import { githubAuth } from "../../auth/index.ts";
import { methodNotAllowed } from "../../server/http.ts";

export const prerender = false;

export const GET: APIRoute = (context) => {
  // Same rule as the login page: only admin paths as a destination (no open redirect).
  const raw = context.url.searchParams.get("next") ?? "";
  const next = /^\/admin(\/[A-Za-z0-9/_-]*)?$/.test(raw) ? raw : "/admin";
  return githubAuth.start(context, next);
};

export const ALL: APIRoute = () => methodNotAllowed(["GET"]);
```

**`src/routes/auth/github-callback.ts`** (nouveau) :

```ts
import type { APIRoute } from "astro";
import { githubAuth } from "../../auth/index.ts";
import { methodNotAllowed } from "../../server/http.ts";

export const prerender = false;

export const GET: APIRoute = async (context) => {
  const result = await githubAuth.callback(context);
  if (!result) return new Response("Connexion refusée", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  // Not a 302: at the end of a redirect chain started on github.com, browsers withhold the
  // SameSite=Strict session cookie. Navigating from this same-site page sends it.
  // result.next only ever matches /^\/admin[A-Za-z0-9/_-]*$/, so it is safe in the markup.
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${result.next}"><title>Connexion…</title><a href="${result.next}">Continuer</a>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
};

export const ALL: APIRoute = () => methodNotAllowed(["GET"]);
```

**`src/index.ts`**, à côté des autres `injectRoute` :

```ts
injectRoute({ pattern: "/auth/github", entrypoint: route("auth/github.ts"), prerender: false });
injectRoute({ pattern: "/auth/github/callback", entrypoint: route("auth/github-callback.ts"), prerender: false });
```

**`src/routes/auth/login.astro`** : remplacez le `<form>` par un lien. La redirection quand une session existe déjà reste en place.

```astro
<a class="button" href={`/auth/github?next=${encodeURIComponent(next)}`}>Se connecter avec GitHub</a>
```

Les routes `/auth/*` gardent automatiquement les en-têtes de sécurité du CMS (CSP, `no-store`, `noindex`). La CSP n'a pas à changer : la redirection vers github.com est une navigation, et les appels à GitHub se font côté serveur.

## 5. Vérifier

- [ ] Un compte GitHub non listé arrive sur « Connexion refusée », et `/admin` le renvoie à la connexion.
- [ ] Rejouer une URL de callback (même `code` et même `state`) échoue : le cookie de `state` a été consommé.
- [ ] Retirer un identifiant de `ADMIN_GITHUB_IDS` puis redéployer coupe sa session ouverte.
- [ ] Une publication fonctionne toujours, et le commit porte le login GitHub de la personne.
- [ ] La règle de pare-feu couvre aussi `/auth/github` ([securite.md](securite.md#2-limitation-de-requêtes)). La règle Hobby, qui vise les `POST` sur `/auth/`, ne la couvre pas : sur Pro, ajoutez `GET /auth/github*`, 20 requêtes par minute.

## 6. Autres fournisseurs

Le schéma est le même (`start` → `callback` → session scellée). Avec Google ou un autre fournisseur OpenID Connect :

- Prenez les adresses `authorization_endpoint` et `token_endpoint` du document `/.well-known/openid-configuration`, demandez le scope `openid email`, et ajoutez PKCE (`code_challenge` en S256) en plus du `state`.
- Vérifiez l'`id_token` reçu : signature, `iss`, `aud`, `exp` et `nonce`. **Ne codez pas cette vérification vous-même** : utilisez une bibliothèque reconnue, par exemple `openid-client` ou `jose`.
- Autorisez la personne sur `sub`, l'identifiant stable. Si vous autorisez par e-mail, exigez `email_verified: true`.
