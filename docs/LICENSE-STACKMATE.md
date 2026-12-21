# Licence (StackMate) — EcoMate-Web

StackMate is the licence source of truth (replaces KeyMate; `KEYMATE_API_URL` is read only as a legacy env fallback).

## Configuration
- `STACKMATE_API_URL` — e.g. `https://sm.commercians.com/api/v1` (deployment config, never hardcoded per client)
- `STACKMATE_PRODUCT_CODE` — product code in StackMate (default `ecomate`); the EcoMate product and all 120 catalogue feature keys must exist in StackMate admin before licences can carry them. Include `catalogue_v2=true` entitlement for explicit-only licences; licences without it keep grandfathered (`defaultOpen`) features.
- `LICENSE_TRIAL_ENABLED` — fresh installs get a 30-day all-open trial (recorded once).
- `LICENSE_DEMO_MODE` — demo only, never on client installs.
- `SKIP_LICENSE_CHECK` — legacy bypass; do not use on demo/client once a licence is provisioned.

## `migration` key (120th, 2026-12-21)
Single↔Multi transfer (protocol SPEC §2.2). Locked in ALL packages by default — never include it in any package/plan grant as standard; unlock is per-subscription entitlement or anytime override (mandatory reason + expiry), and in-app use is Super Admin only. The flag is checked server-side at session creation, target claim, and cutover; if locked mid-transfer the in-flight job finishes but no new session may start. The boolean `migration` feature row (default No) must be created on the EcoMate Single Tenant product in StackMate admin BEFORE any demo unlock: a licence cannot carry a key the product does not define. Demo licence: enable `migration` via override on that licence only. Real client licences stay locked (no override) unless Boss explicitly approves that client's migration.

## Flow
Boot: activate+validate against StackMate, verify Ed25519 entitlement JWT via `GET /licenses/signing-keys`, domain binding checked against activation domain. Periodic revalidation (server `next_validation_after`, else 6h), never per-request. StackMate unreachable: cached licence serves 7-day grace, admin read-only, storefront stays up; after grace admin locks (licence/auth endpoints stay reachable), storefront never dies. Unlicensed features: locked+upgrade in admin, hidden on storefront.

## Demo (no bypass)
Set `LICENSE_DEMO_MODE=true`, remove `SKIP_LICENSE_CHECK`, sign in as super admin, Settings → License → Demo licence: choose All / None / Custom features and provision. This issues a locally-signed Ed25519 entitlement for the demo domain (same verification path as StackMate tokens), stored encrypted; reboot re-verifies offline. Switch presets to prove locked/unlocked per feature. Real StackMate demo licence alternative: create EcoMate product+features in StackMate admin, manual grant, activate with the issued key.
