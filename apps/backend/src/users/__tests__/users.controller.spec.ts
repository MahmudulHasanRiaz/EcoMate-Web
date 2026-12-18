import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { UsersController } from '../users.controller';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';

describe('UsersController', () => {
  it('has RequiresFeature(admin_users) class metadata', () => {
    const featureKey = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      UsersController,
    );
    expect(featureKey).toBe('admin_users');
  });

  it('gates staff mutations with RequiresFeature(admin_staff_users)', () => {
    for (const method of ['deactivate', 'reactivate', 'bulkUpdate', 'invite']) {
      expect(
        Reflect.getMetadata(
          REQUIRES_FEATURE_KEY,
          (UsersController.prototype as any)[method],
        ),
      ).toBe('admin_staff_users');
    }
  });

  it('exposes deactivate/reactivate under edit_users', () => {
    expect(typeof UsersController.prototype.deactivate).toBe('function');
    expect(typeof UsersController.prototype.reactivate).toBe('function');
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, UsersController.prototype.deactivate),
    ).toEqual(['edit_users']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, UsersController.prototype.reactivate),
    ).toEqual(['edit_users']);
  });

  it('has no hard-delete handlers (staff accounts deactivate, never delete)', () => {
    expect((UsersController.prototype as any).remove).toBeUndefined();
    expect((UsersController.prototype as any).bulkDelete).toBeUndefined();
  });
});
