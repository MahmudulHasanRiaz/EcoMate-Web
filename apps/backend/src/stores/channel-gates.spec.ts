import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { StoresController } from './stores.controller';
import { PosOrdersController } from '../pos/pos-orders.controller';
import { SessionsController } from '../pos/sessions.controller';

/**
 * Channel-wise entitlement (MT parity): the stores controller serves
 * ONLY external websites, so its class gate is admin_stores — internal
 * Website, POS/showroom and Phone Call must never be refused by it.
 * POS handlers gate on pos_system alone, unaffected by admin_stores.
 */
describe('sales channel licence gates', () => {
  it('external stores controller requires admin_stores', () => {
    expect(Reflect.getMetadata(REQUIRES_FEATURE_KEY, StoresController)).toBe(
      'admin_stores',
    );
  });

  it('POS controllers require pos_system, not admin_stores', () => {
    for (const ctrl of [PosOrdersController, SessionsController]) {
      expect(Reflect.getMetadata(REQUIRES_FEATURE_KEY, ctrl)).toBe(
        'pos_system',
      );
    }
  });
});
