# Client redeploy safety — EcoMate-Web (demo-proven vs client-owed)

Demo success does NOT prove a client redeploy: demo DB/config differ from a
running client's. Every row below must be checked per client before deploy.

## Evidence matrix
| Area | Demo-proven | Client still owed |
|---|---|---|
| Migrations | 10 additive migrations (20261216010000–20261217000000) applied on demo; startup.sh self-heals failed rows then `prisma migrate deploy` | Client DB drift unknown (demo itself had a drifted StoreWebhookDelivery table). Backup first; watch first boot logs |
| Data | Demo data intact across redeploys | Client order/product/customer counts before vs after; login with old password (dual-verify) |
| Env | Demo needed STACKMATE_API_URL=.../api/v1, STACKMATE_PRODUCT_CODE=ECOMATE, CORS/trusted origins for new admin host | Per client: BETTER_AUTH_SECRET present (compose requires it, no default), CLIENT_DOMAIN, CORS_ORIGIN, STACKMATE_* set, LICENSE_DEMO_MODE=false, SKIP_LICENSE_CHECK=false, RUN_SEED unset |
| Licence | Real StackMate LIC-40001: activate, 118→112 lock, restore 118 | Each client needs own grant incl. every feature they use today + catalogue_v2; old KeyMate row gives NO trial and only 7-day read-only grace until StackMate activation |
| Grandfather | Licences without catalogue_v2 keep defaultOpen features | Explicit catalogue_v2 grant closes anything not granted — grant must be complete |
| Rollback | Additive schema: old image can run on new schema | Licence activation row is overwritten by StackMate activation; rollback = old image + DB backup restore if licence state must revert |
| Storefront | Never dies on licence lock/grace | Verify checkout + payment gateway config live after deploy, not just deploy success |

## Canary checklist (per client, late night, Boss approval)
1. Full DB + uploads backup, restore-tested or at least verified readable.
2. Record counts: orders, products, customers, users; screenshot settings (payment, courier, tracking).
3. Create StackMate customer + licence grant (all current features + catalogue_v2), copy key.
4. Set stack env (above), redeploy ONLY that client.
5. Watch backend logs: migrations applied, no crash loop, licence state.
6. Activate licence in admin; verify feature count + last-seen in StackMate.
7. Verify: admin login (old password), storefront home/product/checkout, test order, courier/tracking settings intact, counts unchanged.
8. Only then consider the next client. Any failure: rollback old image; DB restore only if data/licence state requires it.
