import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { ImportController } from '../import.controller';

describe('ImportController', () => {
  it('has no class-level RequiresFeature (micros gate per method)', () => {
    const featureKey = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      ImportController,
    );
    expect(featureKey).toBeUndefined();
  });

  it('gates product import with admin_import_products', () => {
    expect(
      Reflect.getMetadata(
        REQUIRES_FEATURE_KEY,
        ImportController.prototype.importProducts,
      ),
    ).toBe('admin_import_products');
  });

  it('gates order import with admin_order_import', () => {
    expect(
      Reflect.getMetadata(
        REQUIRES_FEATURE_KEY,
        ImportController.prototype.importOrders,
      ),
    ).toBe('admin_order_import');
  });

  it('leaves job status to the any-of micro check in the handler', () => {
    expect(
      Reflect.getMetadata(
        REQUIRES_FEATURE_KEY,
        ImportController.prototype.getJobStatus,
      ),
    ).toBeUndefined();
  });
});
