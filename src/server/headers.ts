/**
 * Framing policy per CMS route: the editor shell embeds the canvas (same origin only); nothing
 * else may be framed, and nothing may frame the shell.
 */
export type FramePolicy = "none" | "embeds-canvas" | "canvas";

export function framePolicy(pathname: string): FramePolicy {
  if (pathname === "/admin/canvas") return "canvas";
  if (pathname === "/admin/edit") return "embeds-canvas";
  return "none";
}

/** Security headers applied to every CMS response (admin pages, auth, API). */
export function securityHeaders(nonce: string, dev: boolean, frame: FramePolicy = "none"): Record<string, string> {
  const csp = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob:",
    // Vite inlines small font files (subsets) as data: URLs in the site's CSS, shown in the canvas.
    "font-src 'self' data:",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    frame === "embeds-canvas" ? "frame-src 'self'" : "frame-src 'none'",
    frame === "canvas" ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
  ].join("; ");

  return {
    // Vite's dev client injects inline scripts, so the strict CSP is only enforced in production.
    ...(dev ? {} : { "content-security-policy": csp }),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": frame === "canvas" ? "SAMEORIGIN" : "DENY",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "cache-control": "no-store",
    "x-robots-tag": "noindex, nofollow",
  };
}

/**
 * Adds the CSP nonce to inline <script> and <style> elements rendered by Astro (hydration and
 * small bundled scripts, inlined stylesheets, the host layout's own snippets). This is only
 * done on CMS pages, whose HTML never contains author-controlled markup: page data only travels
 * as island props (an escaped attribute) and is rendered client-side by React.
 */
export function addNonce(html: string, nonce: string) {
  return html.replace(/<(script|style)\b(?![^>]*\bnonce=)/gi, `<$1 nonce="${nonce}"`);
}

export function isCmsPath(pathname: string) {
  return (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/api/cms/")
  );
}
