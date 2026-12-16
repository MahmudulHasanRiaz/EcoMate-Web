import {
  parseWorkerMode,
  processorsEnabled,
  schedulersEnabled,
  httpEnabled,
} from './worker-mode';

describe('worker-mode (Phase 6 WS-E, M21)', () => {
  it('defaults to all (zero-change for existing clients)', () => {
    expect(parseWorkerMode({})).toBe('all');
    expect(parseWorkerMode({ WORKER_MODE: '' })).toBe('all');
    expect(parseWorkerMode({ WORKER_MODE: '  ' })).toBe('all');
  });

  it('parses valid modes case/space-insensitively', () => {
    expect(parseWorkerMode({ WORKER_MODE: 'api' })).toBe('api');
    expect(parseWorkerMode({ WORKER_MODE: ' Worker ' })).toBe('worker');
    expect(parseWorkerMode({ WORKER_MODE: 'ALL' })).toBe('all');
  });

  it('invalid value falls back to all (typo never stops processors)', () => {
    expect(parseWorkerMode({ WORKER_MODE: 'wrker' })).toBe('all');
  });

  it.each([
    // mode, processors, schedulers, http
    ['all', true, true, true],
    ['api', false, true, true],
    ['worker', true, false, false],
  ] as const)('%s: processors=%s schedulers=%s http=%s', (mode, p, s, h) => {
    expect(processorsEnabled(mode)).toBe(p);
    expect(schedulersEnabled(mode)).toBe(s);
    expect(httpEnabled(mode)).toBe(h);
  });
});
