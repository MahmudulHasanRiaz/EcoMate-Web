import {
  buildFileUrl,
  canServeMediaFile,
  signLocalMediaUrl,
  storageKeyFromUrl,
  verifyLocalMediaSignature,
  mimeTypeForKey,
} from './storage-keys';

const SECRET = 'test-signing-secret';

describe('buildFileUrl / storageKeyFromUrl stability', () => {
  it('stable URL round-trips, incl. nested keys', () => {
    const url = buildFileUrl('derivatives/abc/small.webp');
    expect(url).toBe('/api/files?key=derivatives%2Fabc%2Fsmall.webp');
    expect(storageKeyFromUrl(url)).toEqual({
      key: 'derivatives/abc/small.webp',
      provider: 'unknown',
    });
  });

  it('legacy forms resolve, foreign/traversal do not', () => {
    expect(storageKeyFromUrl('/uploads/abc.jpg')).toEqual({
      key: 'abc.jpg',
      provider: 'local',
    });
    expect(
      storageKeyFromUrl('https://cdn.example.test/abc.jpg', {
        r2PublicUrl: 'https://cdn.example.test',
      }),
    ).toEqual({ key: 'abc.jpg', provider: 'r2' });
    expect(storageKeyFromUrl('https://other.example/abc.jpg')).toBeNull();
    expect(storageKeyFromUrl('/uploads/../secret.jpg')).toBeNull();
    expect(storageKeyFromUrl('/api/files?key=..%2Fsecret')).toBeNull();
    expect(storageKeyFromUrl('data:image/png;base64,xx')).toBeNull();
  });
});

describe('HMAC signed URLs', () => {
  it('signs and verifies; tamper/expiry/wrong secret fail', () => {
    const url = signLocalMediaUrl('backups/job/a.tar.gz', 900, SECRET, 1_000_000);
    const params = new URL(url, 'http://localhost').searchParams;
    const exp = params.get('exp')!;
    const sig = params.get('sig')!;
    expect(
      verifyLocalMediaSignature('backups/job/a.tar.gz', exp, sig, SECRET, 1_000_000),
    ).toBe(true);
    expect(
      verifyLocalMediaSignature('backups/job/b.tar.gz', exp, sig, SECRET, 1_000_000),
    ).toBe(false);
    expect(
      verifyLocalMediaSignature('backups/job/a.tar.gz', exp, sig, 'wrong', 1_000_000),
    ).toBe(false);
    expect(
      verifyLocalMediaSignature(
        'backups/job/a.tar.gz',
        exp,
        sig,
        SECRET,
        1_000_000 + 901_000,
      ),
    ).toBe(false);
  });
});

describe('canServeMediaFile', () => {
  it('ordinary media is capability-served; sensitive needs signature', () => {
    expect(canServeMediaFile({ key: 'abc.jpg', signatureValid: false })).toBe(true);
    expect(
      canServeMediaFile({ key: 'derivatives/a/s.webp', signatureValid: false }),
    ).toBe(true);
    for (const key of [
      'backups/a.tar.gz',
      'private-local/a',
      'private-r2/a',
      'courier-settlement/a.xlsx',
    ]) {
      expect(canServeMediaFile({ key, signatureValid: false })).toBe(false);
      expect(canServeMediaFile({ key, signatureValid: true })).toBe(true);
    }
    expect(canServeMediaFile({ key: '../x', signatureValid: true })).toBe(false);
  });

  it('mime by extension, unknown is octet-stream', () => {
    expect(mimeTypeForKey('a/b.PNG')).toBe('image/png');
    expect(mimeTypeForKey('a/b.unknownext')).toBe('application/octet-stream');
  });
});
