import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { CheckoutLeadsController } from '../checkout-leads.controller';

describe('CheckoutLeadsController', () => {
  const adminMethods = [
    'findAll',
    'summary',
    'findOne',
    'updateStatus',
    'assign',
    'bulkAssign',
    'bulkStatus',
  ];

  const captureMethods = ['upsert', 'convert'];

  describe('admin methods', () => {
    it.each(adminMethods)(
      'adds RequiresFeature(admin_incomplete_orders) on %s',
      (method) => {
        const meta = Reflect.getMetadata(
          REQUIRES_FEATURE_KEY,
          CheckoutLeadsController.prototype[method],
        );
        expect(meta).toBe('admin_incomplete_orders');
      },
    );
  });

  describe('capture methods', () => {
    it.each(captureMethods)(
      'adds RequiresFeature(admin_checkout_leads) on %s',
      (method) => {
        const meta = Reflect.getMetadata(
          REQUIRES_FEATURE_KEY,
          CheckoutLeadsController.prototype[method],
        );
        expect(meta).toBe('admin_checkout_leads');
      },
    );
  });
});
