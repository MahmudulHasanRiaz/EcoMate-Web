/** Sink transition-guard spec (Phase 7 integrator): legal paths only,
 *  protected physical statuses held, refund never a status move. */
import { statusPath } from './external-order-sink.service';

describe('statusPath', () => {
  it('same/no target is a no-op', () => {
    expect(statusPath('Pending', null)).toEqual([]);
    expect(statusPath('Pending', 'Pending')).toEqual([]);
  });
  it('walks legal intermediates for a new Confirmed/Shipping order', () => {
    expect(statusPath('Pending', 'Confirmed')).toEqual(['Confirmed']);
    expect(statusPath('Pending', 'Shipping')).toEqual(['Confirmed', 'Packed', 'Shipping']);
    expect(statusPath('Pending', 'Hold')).toEqual(['Hold']);
    expect(statusPath('Pending', 'Cancelled')).toEqual(['Cancelled']);
  });
  it('never overwrites protected physical statuses', () => {
    expect(statusPath('Returned', 'Cancelled')).toBeNull();
    expect(statusPath('Delivered', 'Cancelled')).toBeNull();
    expect(statusPath('Partial', 'Delivered')).toBeNull();
    expect(statusPath('Shipping', 'Delivered')).toEqual(['Delivered']);
    expect(statusPath('Shipping', 'Cancelled')).toBeNull();
  });
  it('refund/return targets are never provider status moves', () => {
    expect(statusPath('Pending', 'Returned')).toBeNull();
    expect(statusPath('Delivered', 'Returned')).toBeNull();
  });
  it('never revives Cancelled, never regresses Packed', () => {
    expect(statusPath('Cancelled', 'Confirmed')).toBeNull();
    expect(statusPath('Packed', 'Pending')).toBeNull();
    expect(statusPath('Confirmed', 'Pending')).toBeNull();
  });
});
