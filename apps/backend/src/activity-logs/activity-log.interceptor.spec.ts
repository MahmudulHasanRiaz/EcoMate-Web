import { of } from 'rxjs';
import { ActivityLogInterceptor } from './activity-log.interceptor';

function ctx(req: any) {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as any;
}
const next = { handle: () => of({ ok: true }) } as any;

describe('ActivityLogInterceptor', () => {
  it('records staff mutations incl. cashier', () => {
    const logs = { record: jest.fn(), recordSession: jest.fn() } as any;
    const i = new ActivityLogInterceptor(logs);
    const req = {
      method: 'PATCH',
      originalUrl: '/api/products/123e4567-e89b-12d3-a456-426614174000',
      body: { price: 10 },
      headers: {},
      user: { userId: 'u1', role: 'cashier', firstName: 'A', email: 'a@x' },
    };
    i.intercept(ctx(req), next).subscribe();
    expect(logs.record).toHaveBeenCalledTimes(1);
    expect(logs.record.mock.calls[0][0].category).toBe('Products');
  });

  it('records legacy-JWT session on /auth/me without BA session id', () => {
    const logs = {
      record: jest.fn(),
      recordSession: jest.fn().mockResolvedValue({ recorded: true }),
    } as any;
    const i = new ActivityLogInterceptor(logs);
    const req = {
      method: 'GET',
      originalUrl: '/api/auth/me',
      headers: {},
      user: { userId: 'u2', role: 'superadmin', firstName: 'B', email: 'b@x' },
    };
    i.intercept(ctx(req), next).subscribe();
    expect(logs.recordSession).toHaveBeenCalledTimes(1);
    expect(logs.recordSession.mock.calls[0][0].sessionId).toMatch(/^legacy:u2:/);
  });

  it('skips customer mutations and activity-logs path', () => {
    const logs = { record: jest.fn(), recordSession: jest.fn() } as any;
    const i = new ActivityLogInterceptor(logs);
    for (const req of [
      { method: 'POST', originalUrl: '/api/orders', body: {}, headers: {}, user: { userId: 'c', role: 'customer' } },
      { method: 'POST', originalUrl: '/api/activity-logs', body: {}, headers: {}, user: { userId: 'u', role: 'admin' } },
    ]) i.intercept(ctx(req), next).subscribe();
    expect(logs.record).not.toHaveBeenCalled();
  });
});
