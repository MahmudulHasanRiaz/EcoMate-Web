"use client";

import { useStorefrontConfig } from "@/context/StorefrontConfigContext";
import { resolveDerivativeUrl } from "@/lib/image-derivative";
import { EcoMateLogo } from "./EcoMateLogo";

/**
 * Brand header at the top of the customer login card (Boss 2026-12-07
 * compact widget; multi-tenant login rule verified from staging
 * apps/admin/src/features/auth/auth-brand-header.tsx at EcoMate staging
 * 09b32be0: the brand mark lives INSIDE the card, at its very top and
 * centered, with NO tagline line under the name).
 *
 * What it shows follows the storefront header's own rendering
 * (StoreBrand): the store's configured logo when the display mode asks
 * for it, the favicon + name for name+logo mode. When NO logo is set
 * up, the prepared V2 EcoMate mark (EcoMateLogo, currentColor in
 * EcoMate blue #1446CB) shows ABOVE the store name instead of the bare
 * name alone — the same fallback the staging rule prescribes.
 */
export function CustomerLoginBrandHeader() {
  const { config } = useStorefrontConfig();

  const display = config.systems?.[0]?.display || "name";

  if (display === "logo") {
    return config.branding.storeLogo ? (
      <div className="flex justify-center">
        <img
          src={resolveDerivativeUrl(
            config._mediaMeta,
            config.branding.storeLogo,
            "small",
          )}
          alt={config.store.name}
          className="h-10 w-auto object-contain"
        />
      </div>
    ) : (
      <div className="flex flex-col items-center gap-2 text-center">
        <EcoMateLogo className="h-10 w-10 text-[#1446CB]" aria-hidden />
        <span className="text-lg font-bold tracking-tight text-gray-800">
          {config.store.name}
        </span>
      </div>
    );
  }

  if (display === "name+logo") {
    return config.branding.storefrontFavicon ? (
      <div className="flex items-center justify-center gap-2">
        <img
          src={resolveDerivativeUrl(
            config._mediaMeta,
            config.branding.storefrontFavicon,
            "thumbnail",
          )}
          alt=""
          width={32}
          height={32}
          className="h-8 w-8 rounded object-contain"
        />
        <span className="text-lg font-bold tracking-tight text-gray-800">
          {config.store.name}
        </span>
      </div>
    ) : (
      <div className="flex flex-col items-center gap-2 text-center">
        <EcoMateLogo className="h-10 w-10 text-[#1446CB]" aria-hidden />
        <span className="text-lg font-bold tracking-tight text-gray-800">
          {config.store.name}
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <EcoMateLogo className="h-10 w-10 text-[#1446CB]" aria-hidden />
      <span className="text-lg font-bold tracking-tight text-gray-800">
        {config.store.name}
      </span>
    </div>
  );
}
