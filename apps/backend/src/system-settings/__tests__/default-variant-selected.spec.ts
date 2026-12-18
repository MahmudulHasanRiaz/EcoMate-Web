import { SystemSettingsController } from '../system-settings.controller';

describe('POST /system-settings/default_variant_selected (store-wide, admin-only)', () => {
  function mockSetController() {
    const prisma = {
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest
          .fn()
          .mockImplementation(async ({ create }: any) => create),
      },
    };
    const cache = { delete: jest.fn().mockResolvedValue(undefined) };
    const cachePurge = {
      revalidateStorefront: jest.fn().mockResolvedValue({ status: 'purged' }),
    };
    const ctrl = new SystemSettingsController(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      cache as any,
      { canUse: jest.fn().mockReturnValue(true) } as any,
      cachePurge as any,
    );
    return { ctrl, prisma, cache };
  }

  it.each(['superadmin', 'admin'])(
    'allows %s to set the store-wide value',
    async (role) => {
      const { ctrl, prisma, cache } = mockSetController();
      const res = await ctrl.set(
        'default_variant_selected',
        { value: 'false' },
        { role },
      );
      expect(res).toEqual({ key: 'default_variant_selected', value: 'false' });
      expect(prisma.systemSetting.upsert).toHaveBeenCalledWith({
        where: { key: 'default_variant_selected' },
        create: { key: 'default_variant_selected', value: 'false' },
        update: { value: 'false' },
      });
      expect(cache.delete).toHaveBeenCalledWith('storefront:config');
    },
  );

  it.each(['employee', 'customer', undefined])(
    'forbids role %s from changing it',
    async (role) => {
      const { ctrl, prisma } = mockSetController();
      const user = role === undefined ? undefined : { role };
      await expect(
        ctrl.set('default_variant_selected', { value: 'false' }, user as any),
      ).rejects.toThrow(
        'Only admins may change the default variant selection setting',
      );
      expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    },
  );

  it('rejects non-boolean values from an admin', async () => {
    const { ctrl, prisma } = mockSetController();
    await expect(
      ctrl.set(
        'default_variant_selected',
        { value: 'yes' },
        { role: 'admin' },
      ),
    ).rejects.toThrow('default_variant_selected must be true or false');
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
  });
});
