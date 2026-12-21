import {
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { FEATURE_KEY } from '@ecomate/feature-flags';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import {
  MigrationAdminController,
  MigrationPeerController,
} from './migration.controller';

describe('migration controller gating (§2.2/§2.3)', () => {
  it('admin controller is superadmin-only + migration feature', () => {
    expect(Reflect.getMetadata(ROLES_KEY, MigrationAdminController)).toEqual([
      'superadmin',
    ]);
    expect(Reflect.getMetadata(FEATURE_KEY, MigrationAdminController)).toEqual({
      feature: 'migration',
      dependencies: [],
    });
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, MigrationAdminController)).toBeUndefined();
  });

  it('no duplicate method+path across admin and peer controllers (Fastify boot FATAL guard)', () => {
    const seen = new Map<string, string>();
    for (const ctrl of [MigrationAdminController, MigrationPeerController]) {
      const base = Reflect.getMetadata(PATH_METADATA, ctrl) as string;
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const handler = (ctrl.prototype as any)[name];
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined) continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
        const key = `${method} /${base}/${path}`.replace(/\/+/g, '/');
        expect(seen.has(key)).toBe(false);
        seen.set(key, `${ctrl.name}.${name}`);
      }
    }
    expect(seen.size).toBeGreaterThan(20);
  });

  it('peer controller is public at guard layer (code/token auth in service)', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, MigrationPeerController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, MigrationPeerController)).toBeUndefined();
    expect(Reflect.getMetadata(FEATURE_KEY, MigrationPeerController)).toBeUndefined();
  });
});
