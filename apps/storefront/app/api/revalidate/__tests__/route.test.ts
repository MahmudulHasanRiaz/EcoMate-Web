import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
}));

import { revalidateTag } from 'next/cache';
import { POST } from '../route';

const mockedRevalidateTag = vi.mocked(revalidateTag);
const SECRET = 'test-revalidation-secret';

function makeRequest(opts: {
  secret?: string | null;
  body?: unknown;
  url?: string;
} = {}): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (opts.secret) headers.set('x-revalidation-secret', opts.secret);
  return new Request(opts.url ?? 'http://localhost/api/revalidate', {
    method: 'POST',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

describe('POST /api/revalidate (P4)', () => {
  beforeEach(() => {
    mockedRevalidateTag.mockReset();
  });

  afterEach(() => {
    delete process.env.REVALIDATION_SECRET;
    delete process.env.REVALIDATION_SECRET_FILE;
    vi.restoreAllMocks();
  });

  it('is disabled (401, no revalidation) when REVALIDATION_SECRET is unset', async () => {
    delete process.env.REVALIDATION_SECRET;
    delete process.env.REVALIDATION_SECRET_FILE;
    const res = await POST(makeRequest({ secret: SECRET, body: { tags: ['products'] } }));
    expect(res.status).toBe(401);
    expect(mockedRevalidateTag).not.toHaveBeenCalled();
  });

  it('accepts the generated secret file when env is absent', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revalidation-route-'));
    const file = path.join(dir, 'revalidation.secret');
    const fileSecret = 'generated-file-secret-with-enough-length';
    fs.writeFileSync(file, fileSecret);
    delete process.env.REVALIDATION_SECRET;
    process.env.REVALIDATION_SECRET_FILE = file;

    const res = await POST(makeRequest({ secret: fileSecret, body: { tags: ['products'] } }));

    expect(res.status).toBe(200);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('products', { expire: 0 });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('falls back to the generated secret file after env is removed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revalidation-route-'));
    const file = path.join(dir, 'revalidation.secret');
    const fileSecret = 'generated-file-secret-with-enough-length';
    fs.writeFileSync(file, fileSecret);
    process.env.REVALIDATION_SECRET_FILE = file;
    process.env.REVALIDATION_SECRET = SECRET;

    const envRes = await POST(makeRequest({ secret: fileSecret, body: { tags: ['products'] } }));
    expect(envRes.status).toBe(401);

    delete process.env.REVALIDATION_SECRET;
    const fallbackRes = await POST(makeRequest({ secret: fileSecret, body: { tags: ['products'] } }));

    expect(fallbackRes.status).toBe(200);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('products', { expire: 0 });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('picks up a secret file created after boot', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revalidation-route-'));
    const file = path.join(dir, 'revalidation.secret');
    const fileSecret = 'generated-file-secret-with-enough-length';
    delete process.env.REVALIDATION_SECRET;
    process.env.REVALIDATION_SECRET_FILE = file;

    const before = await POST(makeRequest({ secret: fileSecret, body: { tags: ['products'] } }));
    expect(before.status).toBe(401);

    fs.writeFileSync(file, fileSecret);
    const after = await POST(makeRequest({ secret: fileSecret, body: { tags: ['products'] } }));

    expect(after.status).toBe(200);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('products', { expire: 0 });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('rejects a wrong secret with 401 and does not revalidate', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const res = await POST(makeRequest({ secret: 'wrong-secret-value', body: { tags: ['products'] } }));
    expect(res.status).toBe(401);
    expect(mockedRevalidateTag).not.toHaveBeenCalled();
  });

  it('rejects a missing secret with 401', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const res = await POST(makeRequest({ body: { tags: ['products'] } }));
    expect(res.status).toBe(401);
    expect(mockedRevalidateTag).not.toHaveBeenCalled();
  });

  it('revalidates allowlisted tags from the JSON body with immediate expiry', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const res = await POST(makeRequest({ secret: SECRET, body: { tags: ['products', 'config'] } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ revalidated: true, tags: ['products', 'config'] });
    expect(mockedRevalidateTag).toHaveBeenCalledTimes(2);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('products', { expire: 0 });
    expect(mockedRevalidateTag).toHaveBeenCalledWith('config', { expire: 0 });
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('accepts a Bearer authorization header and ?tag= query params', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const req = new Request('http://localhost/api/revalidate?tag=config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}` },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('config', { expire: 0 });
  });

  it('returns 400 and revalidates nothing for unknown tags only', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const res = await POST(makeRequest({ secret: SECRET, body: { tags: ['orders', 'secrets'] } }));
    expect(res.status).toBe(400);
    expect(mockedRevalidateTag).not.toHaveBeenCalled();
  });

  it('ignores unknown tags when at least one valid tag is present', async () => {
    process.env.REVALIDATION_SECRET = SECRET;
    const res = await POST(makeRequest({ secret: SECRET, body: { tags: ['products', 'bogus'] } }));
    expect(res.status).toBe(200);
    expect(mockedRevalidateTag).toHaveBeenCalledTimes(1);
    expect(mockedRevalidateTag).toHaveBeenCalledWith('products', { expire: 0 });
  });
});
