"use client";

import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useStorefrontConfig } from "@/context/StorefrontConfigContext";
import { hasLicenseFeature } from "@/lib/api/storefront-config";
import { EcoMateLoader } from "../../../components/EcoMateLoader";
import { ReferralSection } from "../account/sections/ReferralSection";

/**
 * Customer referral page (/referral): the standalone home for the same
 * ReferralSection shown in the account page, so a direct visit no
 * longer 404s while the program is enabled.
 *
 * Gating mirrors the rest of the referral surface:
 * - license add-on (storefront_referral) off → plain not-available
 *   state, same as the /refer/[code] landing;
 * - program disabled in settings / inactive / API failure → the
 *   section's unavailable state (showUnavailableState), never a blank
 *   page;
 * - signed out → sign-in prompt to /account, the storefront's login
 *   surface (same handling as the account page itself).
 */
export default function ReferralPage() {
  const { config } = useStorefrontConfig();
  const { user, loading } = useAuth();
  const enabled = hasLicenseFeature(config, "storefront_referral");

  if (!enabled) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-gray-800 mb-2">Referral not available</h1>
        <p className="text-sm text-gray-500 mb-6">The referral program is not available.</p>
        <Link href="/" className="text-sm font-semibold text-brand-blue">Continue shopping</Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-md mx-auto px-4 py-24 flex items-center justify-center">
        <EcoMateLoader size="lg" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-gray-800 mb-2">Refer a Friend</h1>
        <p className="text-sm text-gray-500 mb-6">
          Sign in to get your referral link and see your rewards.
        </p>
        <Link
          href="/account"
          className="inline-flex h-10 px-5 items-center bg-brand-blue hover:bg-brand-blue/90 text-white text-sm font-semibold rounded-[4px]"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 md:py-12">
      <h1 className="sr-only">Refer a Friend</h1>
      <ReferralSection showUnavailableState />
    </div>
  );
}
