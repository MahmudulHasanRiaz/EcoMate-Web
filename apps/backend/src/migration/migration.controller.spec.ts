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

  it('peer controller is public at guard layer (code/token auth in service)', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, MigrationPeerController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, MigrationPeerController)).toBeUndefined();
    expect(Reflect.getMetadata(FEATURE_KEY, MigrationPeerController)).toBeUndefined();
  });
});
