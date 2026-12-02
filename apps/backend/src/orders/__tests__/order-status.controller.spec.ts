import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { OrderStatusController } from '../order-status.controller';

describe('OrderStatusController', () => {
  it('derives canonical transitions from the runtime gate map', async () => {
    const rows = [
      { id: 'status-packed', name: 'Packed', nextStatuses: ['status-cancelled'] },
      { id: 'status-hold', name: 'Packing Hold', nextStatuses: [] },
      { id: 'status-cancelled', name: 'Cancelled', nextStatuses: [] },
      { id: 'status-custom', name: 'Custom Review', nextStatuses: ['status-packed', 'missing'] },
    ];
    const controller = new OrderStatusController({
      orderStatus: { findMany: jest.fn().mockResolvedValue(rows) },
    } as any);

    const result = await controller.findAll();

    expect(result.find((r: any) => r.name === 'Packing Hold')?.nextStatuses).toEqual([
      'status-packed',
      'status-cancelled',
    ]);
    expect(result.find((r: any) => r.name === 'Packed')?.nextStatuses).toEqual([
      'status-hold',
    ]);
    expect(result.find((r: any) => r.name === 'Custom Review')?.nextStatuses).toEqual([
      'status-packed',
    ]);
  });

  it('has RequiresFeature(admin_orders) metadata', () => {
    const featureKey = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      OrderStatusController,
    );
    expect(featureKey).toBe('admin_orders');
  });
});
