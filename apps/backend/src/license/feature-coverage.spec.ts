import { readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { FEATURE_KEYS } from '@ecomate/shared-types';

/**
 * All-feature licence coverage gate (2026-12-18 audit).
 *
 * Every catalogue key must be referenced by real enforcement code
 * (backend guard/service, admin UI gate, storefront gate) — not only by
 * the catalogue itself, the upgrade-message map, tests, or docs. The
 * audit found 22 of 118 keys with zero enforcement references; this
 * test keeps that class of leak from returning.
 *
 * Allowlist = keys with no distinct in-app surface today. They must
 * not be sold as working features until a surface exists:
 * - admin_advanced_inventory: no distinct surface (transfers/reports
 *   live under admin_inventory; valuation/warehouses have own keys).
 * - custom_domain: deployment-level (DNS/SSL), no in-app mapping.
 */
const NO_SURFACE_ALLOWLIST = new Set([
  'admin_advanced_inventory',
  'custom_domain',
]);

const REPO_ROOT = resolve(__dirname, '../../../..');
const SCAN_ROOTS = [
  'apps/backend/src',
  'apps/admin/src',
  'apps/storefront',
  'apps/pos/src',
  'packages',
];
const SKIP_PATH_PARTS = [
  'node_modules',
  'dist',
  '.next',
  '__tests__',
  '.spec.',
  '.test.',
  // Upgrade-message copy is not enforcement.
  'features/errors/license-denied',
  // The catalogue definition itself is not enforcement.
  'shared-types/src/license-types',
];

function collectFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (SKIP_PATH_PARTS.some((part) => full.includes(part))) continue;
    const stat = statSync(full);
    if (stat.isDirectory()) collectFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('licence feature coverage', () => {
  it('every catalogue key has an enforcement reference', () => {
    const files = SCAN_ROOTS.flatMap((root) =>
      collectFiles(join(REPO_ROOT, root)),
    );
    const corpus = files
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');

    const unenforced = FEATURE_KEYS.filter(
      (key) =>
        !NO_SURFACE_ALLOWLIST.has(key) &&
        !corpus.includes(`'${key}'`) &&
        !corpus.includes(`"${key}"`) &&
        !corpus.includes('`' + key + '`'),
    );

    expect(unenforced).toEqual([]);
  });

  it('allowlisted no-surface keys stay in the catalogue', () => {
    for (const key of NO_SURFACE_ALLOWLIST) {
      expect(FEATURE_KEYS).toContain(key);
    }
  });
});
