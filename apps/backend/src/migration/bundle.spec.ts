import * as crypto from 'crypto';
import { mkdtemp, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  FrameType,
  decryptFrame,
  fingerprintOf,
  generateInstanceKeyPair,
  indexPackageFrames,
  readFrameBytes,
  readPackageHeader,
  unwrapPackageKeyAsTarget,
  unwrapPackageKeyWithPassphrase,
  verifyPackage,
  wrapPackageKeyForPassphrase,
  wrapPackageKeyForTarget,
  writePackage,
  type PackageHeader,
} from './bundle';

const SECRET = 'sk_live_FIXTURE_SECRET_DO_NOT_LEAK_12345';

async function makePackage(passphrase = 'correct horse battery staple') {
  const dir = await mkdtemp(join(tmpdir(), 'ecomig-'));
  const path = join(dir, 'test.ecomate');
  const identity = generateInstanceKeyPair();
  const packageKey = crypto.randomBytes(32);
  const { wrapped, kdf } = wrapPackageKeyForPassphrase(packageKey, passphrase);
  const header: PackageHeader = {
    format: 'ecomate-migration',
    format_version: 1,
    protocol_version: '1.0',
    migration_id: crypto.randomUUID(),
    package_id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    source: {
      kind: 'single',
      instance_id: crypto.randomUUID(),
      app_version: '0.0.1',
      schema_version: '20261221000000',
      store_name: 'Test Store',
      store_domain: 'test.example',
    },
    mode: 'replace',
    encryption: { cipher: 'AES-256-GCM', key_wrap: 'passphrase', kdf, wrapped_key_b64: wrapped },
    signing: {
      algorithm: 'Ed25519',
      public_key_b64: identity.publicKeyB64,
      fingerprint: fingerprintOf(identity.publicKeyB64),
    },
  };
  const tablePlain = Buffer.from(`1\tWidget\t${SECRET}\n2\tGadget\tplain\n`, 'utf8');
  const manifest = { manifest_version: 1, note: 'fixture' };
  const written = await writePackage({
    path,
    header,
    manifest,
    packageKey,
    signingPrivateKeyB64: identity.privateKeyB64,
    segments: [
      {
        segmentId: 1,
        type: FrameType.TABLE_DATA,
        plaintextBytes: tablePlain.length,
        chunks: async function* () {
          yield tablePlain;
        },
      },
    ],
  });
  return { path, identity, packageKey, header, tablePlain, written };
}

describe('bundle (.ecomate package, SPEC §6)', () => {
  it('round-trips: header, manifest frame, table frame, trailer verify', async () => {
    const { path, packageKey, tablePlain } = await makePackage();
    const { header } = await readPackageHeader(path);
    expect(header.format).toBe('ecomate-migration');
    expect(header.encryption.kdf?.name).toBe('argon2id');
    const verified = await verifyPackage(path);
    expect(verified.frameCount).toBe(2);
    const { index } = await indexPackageFrames(path);
    expect(index.map((f) => f.seq)).toEqual([0, 1]);
    const manifestFrame = decryptFrame(packageKey, await readFrameBytes(path, index[0]));
    expect(JSON.parse(manifestFrame.plaintext.toString())).toEqual({
      manifest_version: 1,
      note: 'fixture',
    });
    const tableFrame = decryptFrame(packageKey, await readFrameBytes(path, index[1]));
    expect(tableFrame.plaintext.equals(tablePlain)).toBe(true);
  });

  it('contains no plaintext secret anywhere in the file bytes', async () => {
    const { path } = await makePackage();
    const bytes = await readFile(path);
    expect(bytes.includes(Buffer.from(SECRET))).toBe(false);
    expect(bytes.includes(Buffer.from('Widget'))).toBe(false);
    // Header disclosure is store name/domain only (§6.4).
    expect(bytes.includes(Buffer.from('Test Store'))).toBe(true);
  });

  it('wrong passphrase cannot unwrap the package key', async () => {
    const { path } = await makePackage();
    const { header } = await readPackageHeader(path);
    expect(() => unwrapPackageKeyWithPassphrase(header, 'wrong passphrase here')).toThrow();
    const key = unwrapPackageKeyWithPassphrase(header, 'correct horse battery staple');
    expect(key.length).toBe(32);
  });

  it('tampered package fails signature/hash verification whole', async () => {
    const { path } = await makePackage();
    const bytes = Buffer.from(await readFile(path));
    bytes[bytes.length - 60] ^= 0xff; // flip a ciphertext byte
    await writeFile(path, bytes);
    await expect(verifyPackage(path)).rejects.toThrow(/hash mismatch|signature/i);
  });

  it('tampered frame fails GCM authentication (AAD binds seq/segment/type)', async () => {
    const { path, packageKey } = await makePackage();
    const { index } = await indexPackageFrames(path);
    const frame = Buffer.from(await readFrameBytes(path, index[1]));
    frame[40] ^= 0xff;
    expect(() => decryptFrame(packageKey, frame)).toThrow();
    // Transplanting frame 1 at seq 0 position also fails via AAD.
    const swapped = Buffer.from(await readFrameBytes(path, index[1]));
    swapped.writeBigUInt64BE(0n, 2);
    expect(() => decryptFrame(packageKey, swapped)).toThrow();
  });

  it('wraps package key to target Ed25519 key via X25519 conversion', () => {
    const target = generateInstanceKeyPair();
    const packageKey = crypto.randomBytes(32);
    const { wrapped, ephemeralPublicKeyB64 } = wrapPackageKeyForTarget(
      packageKey,
      target.publicKeyB64,
    );
    const unwrapped = unwrapPackageKeyAsTarget(
      wrapped,
      ephemeralPublicKeyB64,
      target.privateKeyB64,
    );
    expect(unwrapped.equals(packageKey)).toBe(true);
    const stranger = generateInstanceKeyPair();
    expect(() =>
      unwrapPackageKeyAsTarget(wrapped, ephemeralPublicKeyB64, stranger.privateKeyB64),
    ).toThrow();
  });
});
