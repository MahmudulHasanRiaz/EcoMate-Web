import { QueueHealthService } from './queue-health.service';

function makeService(queues: unknown[]) {
  const discovery = {
    getProviders: () => queues.map((instance) => ({ instance })),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new QueueHealthService(discovery as any);
}

// Real BullMQ Queue instances are required by the instanceof filter, so
// these specs use the class prototype without opening a Redis connection.
import { Queue } from 'bullmq';
function fakeQueue(name: string, counts: () => Promise<Record<string, number>>) {
  const q = Object.create(Queue.prototype) as Queue;
  Object.defineProperty(q, 'name', { value: name });
  q.getJobCounts = counts as Queue['getJobCounts'];
  return q;
}

describe('QueueHealthService (Phase 6 WS-E)', () => {
  it('zero queues is ok, not failed', async () => {
    await expect(makeService([]).check()).resolves.toEqual({
      ok: true,
      queues: [],
    });
  });

  it('failed jobs are informational, not a readiness failure', async () => {
    const svc = makeService([
      fakeQueue('email', async () => ({ failed: 3 })),
    ]);
    await expect(svc.check()).resolves.toEqual({
      ok: true,
      queues: [{ name: 'email', ok: true, failed: 3 }],
    });
  });

  it('a queue that errors fails the check', async () => {
    const svc = makeService([
      fakeQueue('inbox-send', async () => {
        throw new Error('redis down');
      }),
    ]);
    const res = await svc.check();
    expect(res.ok).toBe(false);
    expect(res.queues).toEqual([{ name: 'inbox-send', ok: false, failed: 0 }]);
  });
});
