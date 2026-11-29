/// <reference types="astro/client" />

declare module "virtual:giotti-cms/config" {
  const config: import("./config.ts").ResolvedCmsConfig;
  export default config;
}

declare module "astro:env/server" {
  export function getSecret(key: string): string | undefined;
}

declare namespace App {
  interface Locals {
    /** Per-request CSP nonce for inline scripts and styles on CMS pages. */
    cmsNonce?: string;
  }
}

declare module "virtual:giotti-cms/blocks" {
  const registry: import("./blocks/define.ts").BlockRegistry;
  export default registry;
}

declare module "virtual:giotti-cms/data" {
  const registry: import("./data/define.ts").DataRegistry;
  export default registry;
}

declare module "virtual:giotti-cms/frame" {
  const Frame: import("react").ComponentType<{ route: import("./blocks/Editable.tsx").Route; children: import("react").ReactNode }>;
  export default Frame;
}

declare module "virtual:giotti-cms/layout" {
  const Layout: (props: Record<string, unknown>) => unknown;
  export default Layout;
}

declare module "virtual:giotti-cms/editor-styles" {}
