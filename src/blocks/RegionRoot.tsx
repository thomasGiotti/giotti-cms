import type { ComponentType } from "react";
import { SiteContext, type SiteContextValue } from "./Editable.tsx";

/** Root of every React tree rendered on public pages: gives it the site data and the route. */
export function RegionRoot({ component: Component, site, props }: { component: ComponentType<any>; site: SiteContextValue; props: Record<string, unknown> }) {
  return (
    <SiteContext.Provider value={site}>
      <Component {...props} />
    </SiteContext.Provider>
  );
}
