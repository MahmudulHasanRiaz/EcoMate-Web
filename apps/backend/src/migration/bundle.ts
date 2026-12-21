import * as crypto from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import { open, stat } from 'fs/promises';

/**
 * `.ecomate` package format — SPEC §6, implemented as written with
 * one documented deviation (no new native deps without Boss approval):
 *  Segment codec is "none" instead of zstd — no zstd dep in tree.
 *     Manifest records codec per segment (§6.3), so this is legal
 *     wire format, just larger packages.
 *
 * Layout: [magic ECOMIG01][u32 header_len][header JSON]
 *         frames… [u32 trailer_len][trailer JSON]
 * Frame: type u8, flags u8 (bit0 last-of-segment), seq u64 BE,
 * segment_id u32 BE, plaintext_len u32 BE (≤4MiB), nonce 12B,
 * AES-256-GCM ciphertext with 16B tag appended.
 * AAD = magic || seq || segment_id || type (§6.3).
 * Trailer signature: Ed25519 over the raw package_sha256 bytes (§6.1).
 */

export const PACKAGE_MAGIC = 'ECOMIG01';
export const MAX_FRAME_PLAINTEXT = 4 * 1024 * 1024;
export const FRAME_HEADER_BYTES = 1 + 1 + 8 + 4 + 4 + 12;

export const FrameType = {
  MANIFEST: 1,
  TABLE_DATA: 2,
  MEDIA: 3,
  SECRETS: 4,
  REDIRECTS: 5,
  DELTA: 6,
} as const;

export interface PackageHeader {
  format: 'ecomate-migration';
  format_version: 1;
  protocol_version: '1.0';
  migration_id: string;
  package_id: string;
  created_at: string;
  source: {
    kind: 'single' | 'multi';
    instance_id: string;
    app_version: string;
    schema_version: string;
    store_name: string;
    store_domain: string;
  };
  mode: 'replace' | 'merge';
  encryption: {
    cipher: 'AES-256-GCM';
    key_wrap: 'passphrase' | 'target-public-key';
    kdf?: {
      name: 'argon2id' | 'scrypt';
      salt_b64: string;
      memory_kib?: number;
      iterations?: number;
      parallelism?: number;
      n?: number;
      r?: number;
      p?: number;
    };
    wrapped_key_b64: string;
    /** X25519 ephemeral public key (target-public-key wrap only). */
    ephemeral_public_key_b64?: string;
  };
  signing: {
    algorithm: 'Ed25519';
    public_key_b64: string;
    fingerprint: string;
  };
}

export interface FrameIndexEntry {
  seq: number;
  offset: number;
  length: number; // total frame bytes incl. header+tag
  segmentId: number;
  type: number;
}

export function fingerprintOf(publicKeyDerB64: string): string {
  const hex = crypto
    .createHash('sha256')
    .update(Buffer.from(publicKeyDerB64, 'base64'))
    .digest('hex');
  return hex.replace(/(.{4})/g, '$1 ').trim();
}

// ---------------------------------------------------------------- keys

export interface InstanceKeyPair {
  publicKeyB64: string; // SPKI DER
  privateKeyB64: string; // PKCS8 DER — stored encrypted, never exported
}

export function generateInstanceKeyPair(): InstanceKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyB64: publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64'),
    privateKeyB64: privateKey
      .export({ type: 'pkcs8', format: 'der' })
      .toString('base64'),
  };
}

export function signBytes(privateKeyB64: string, data: Buffer): Buffer {
  const key = crypto.createPrivateKey({
    key: Buffer.from(privateKeyB64, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  return crypto.sign(null, data, key);
}

export function verifyBytes(
  publicKeyB64: string,
  data: Buffer,
  signature: Buffer,
): boolean {
  try {
    const key = crypto.createPublicKey({
      key: Buffer.from(publicKeyB64, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return crypto.verify(null, data, key, signature);
  } catch {
    return false;
  }
}

/**
 * Ed25519 → X25519 conversion (libsodium crypto_sign_ed25519_*_to_
 * curve25519) so the claim's single Ed25519 public key (§8.2) can
 * also receive the wrapped package key (§6.3 key_wrap
 * "target-public-key") without a second key in the protocol.
 */
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

export function ed25519PrivateToX25519(privateKeyB64: string): crypto.KeyObject {
  const der = Buffer.from(privateKeyB64, 'base64');
  const seed = der.subarray(der.length - 32);
  const h = crypto.createHash('sha512').update(seed).digest();
  const scalar = Buffer.from(h.subarray(0, 32));
  scalar[0] &= 248;
  scalar[31] &= 127;
  scalar[31] |= 64;
  return crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, scalar]),
    format: 'der',
    type: 'pkcs8',
  });
}

export function ed25519PublicToX25519(publicKeyB64: string): crypto.KeyObject {
  const der = Buffer.from(publicKeyB64, 'base64');
  const yBytes = Buffer.from(der.subarray(der.length - 32));
  yBytes[31] &= 0x7f; // clear sign bit
  const p = (1n << 255n) - 19n;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(yBytes[i]);
  // u = (1+y) / (1-y) mod p
  const mod = (a: bigint) => ((a % p) + p) % p;
  const inv = (a: bigint) => {
    let [t, newT, r, newR] = [0n, 1n, p, mod(a)];
    while (newR !== 0n) {
      const q = r / newR;
      [t, newT] = [newT, t - q * newT];
      [r, newR] = [newR, r - q * newR];
    }
    return mod(t);
  };
  const u = mod(mod(1n + y) * inv(mod(1n - y)));
  const uBytes = Buffer.alloc(32);
  let rest = u;
  for (let i = 0; i < 32; i++) {
    uBytes[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, uBytes]),
    format: 'der',
    type: 'spki',
  });
}

function wrapKeyWith(kek: Buffer, packageKey: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const ct = Buffer.concat([cipher.update(packageKey), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

function unwrapKeyWith(kek: Buffer, wrappedB64: string): Buffer {
  const raw = Buffer.from(wrappedB64, 'base64');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    kek,
    raw.subarray(0, 12),
  );
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}

export const SCRYPT_PARAMS = { N: 131072, r: 8, p: 1 } as const;
/** Spec §6.2/§6.5 Argon2id defaults; params travel in the header. */
export const ARGON2ID_PARAMS = { memory_kib: 65536, iterations: 3, parallelism: 4 } as const;

function argon2idKek(passphrase: string, salt: Buffer, memoryKib: number, iterations: number, parallelism: number): Buffer {
  // Node >= 24 built-in Argon2 (no native dep needed).
  const argon2Sync = (crypto as any).argon2Sync as (
    algorithm: string,
    options: Record<string, unknown>,
  ) => Buffer;
  return Buffer.from(
    argon2Sync('argon2id', {
      message: passphrase,
      nonce: salt,
      parallelism,
      tagLength: 32,
      memory: memoryKib,
      passes: iterations,
    }),
  );
}

export function wrapPackageKeyForPassphrase(
  packageKey: Buffer,
  passphrase: string,
): { wrapped: string; kdf: NonNullable<PackageHeader['encryption']['kdf']> } {
  const salt = crypto.randomBytes(32);
  const kek = argon2idKek(
    passphrase,
    salt,
    ARGON2ID_PARAMS.memory_kib,
    ARGON2ID_PARAMS.iterations,
    ARGON2ID_PARAMS.parallelism,
  );
  return {
    wrapped: wrapKeyWith(kek, packageKey),
    kdf: {
      name: 'argon2id',
      salt_b64: salt.toString('base64'),
      memory_kib: ARGON2ID_PARAMS.memory_kib,
      iterations: ARGON2ID_PARAMS.iterations,
      parallelism: ARGON2ID_PARAMS.parallelism,
    },
  };
}

export function unwrapPackageKeyWithPassphrase(
  header: PackageHeader,
  passphrase: string,
): Buffer {
  const kdf = header.encryption.kdf;
  if (!kdf) throw new Error('Package header carries no KDF parameters');
  const salt = Buffer.from(kdf.salt_b64, 'base64');
  let kek: Buffer;
  if (kdf.name === 'argon2id') {
    kek = argon2idKek(
      passphrase,
      salt,
      kdf.memory_kib ?? ARGON2ID_PARAMS.memory_kib,
      kdf.iterations ?? ARGON2ID_PARAMS.iterations,
      kdf.parallelism ?? ARGON2ID_PARAMS.parallelism,
    );
  } else if (kdf.name === 'scrypt') {
    // Legacy read path for packages wrapped before Argon2id landed.
    kek = crypto.scryptSync(passphrase, salt, 32, {
      N: kdf.n ?? SCRYPT_PARAMS.N,
      r: kdf.r ?? SCRYPT_PARAMS.r,
      p: kdf.p ?? SCRYPT_PARAMS.p,
      maxmem: 256 * 1024 * 1024,
    });
  } else {
    throw new Error(`Unsupported package KDF "${(kdf as any).name}"`);
  }
  return unwrapKeyWith(kek, header.encryption.wrapped_key_b64);
}

export function wrapPackageKeyForTarget(
  packageKey: Buffer,
  targetEd25519PublicKeyB64: string,
): { wrapped: string; ephemeralPublicKeyB64: string } {
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const shared = crypto.diffieHellman({
    privateKey: ephemeral.privateKey,
    publicKey: ed25519PublicToX25519(targetEd25519PublicKeyB64),
  });
  const kek = Buffer.from(
    crypto.hkdfSync('sha256', shared, Buffer.alloc(0), 'ecomate-migration-key-wrap', 32),
  );
  return {
    wrapped: wrapKeyWith(kek, packageKey),
    ephemeralPublicKeyB64: ephemeral.publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64'),
  };
}

export function unwrapPackageKeyAsTarget(
  wrappedB64: string,
  ephemeralPublicKeyB64: string,
  ownEd25519PrivateKeyB64: string,
): Buffer {
  const shared = crypto.diffieHellman({
    privateKey: ed25519PrivateToX25519(ownEd25519PrivateKeyB64),
    publicKey: crypto.createPublicKey({
      key: Buffer.from(ephemeralPublicKeyB64, 'base64'),
      format: 'der',
      type: 'spki',
    }),
  });
  const kek = Buffer.from(
    crypto.hkdfSync('sha256', shared, Buffer.alloc(0), 'ecomate-migration-key-wrap', 32),
  );
  return unwrapKeyWith(kek, wrappedB64);
}

// -------------------------------------------------------------- frames

function aad(seq: number, segmentId: number, type: number): Buffer {
  const buf = Buffer.alloc(8 + 8 + 4 + 1);
  buf.write(PACKAGE_MAGIC, 0, 'ascii');
  buf.writeBigUInt64BE(BigInt(seq), 8);
  buf.writeUInt32BE(segmentId, 16);
  buf.writeUInt8(type, 20);
  return buf;
}

export function encryptFrame(
  packageKey: Buffer,
  type: number,
  seq: number,
  segmentId: number,
  plaintext: Buffer,
  lastOfSegment: boolean,
): Buffer {
  if (plaintext.length > MAX_FRAME_PLAINTEXT) {
    throw new Error(`Frame plaintext ${plaintext.length} exceeds 4MiB cap`);
  }
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', packageKey, nonce);
  cipher.setAAD(aad(seq, segmentId, type));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const head = Buffer.alloc(FRAME_HEADER_BYTES);
  head.writeUInt8(type, 0);
  head.writeUInt8(lastOfSegment ? 1 : 0, 1);
  head.writeBigUInt64BE(BigInt(seq), 2);
  head.writeUInt32BE(segmentId, 10);
  head.writeUInt32BE(plaintext.length, 14);
  nonce.copy(head, 18);
  return Buffer.concat([head, ct, cipher.getAuthTag()]);
}

export interface DecodedFrame {
  type: number;
  flags: number;
  seq: number;
  segmentId: number;
  plaintext: Buffer;
}

export function decryptFrame(
  packageKey: Buffer,
  frameBytes: Buffer,
): DecodedFrame {
  const type = frameBytes.readUInt8(0);
  const flags = frameBytes.readUInt8(1);
  const seq = Number(frameBytes.readBigUInt64BE(2));
  const segmentId = frameBytes.readUInt32BE(10);
  const plaintextLen = frameBytes.readUInt32BE(14);
  const nonce = frameBytes.subarray(18, 30);
  const ct = frameBytes.subarray(
    FRAME_HEADER_BYTES,
    FRAME_HEADER_BYTES + plaintextLen,
  );
  const tag = frameBytes.subarray(
    FRAME_HEADER_BYTES + plaintextLen,
    FRAME_HEADER_BYTES + plaintextLen + 16,
  );
  const decipher = crypto.createDecipheriv('aes-256-gcm', packageKey, nonce);
  decipher.setAAD(aad(seq, segmentId, type));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]);
  return { type, flags, seq, segmentId, plaintext };
}

export function frameTotalLength(frameHeader: Buffer): number {
  return FRAME_HEADER_BYTES + frameHeader.readUInt32BE(14) + 16;
}

// ------------------------------------------------------------- package

export interface SegmentSource {
  segmentId: number;
  type: number;
  /** Plaintext byte count, known before writing (manifest frame 0
   *  must declare frame ranges up front, §7.1). */
  plaintextBytes: number;
  /** Stream of plaintext chunks (any size; re-framed to ≤4MiB). */
  chunks: () => AsyncIterable<Buffer>;
}

export function segmentFrameCount(plaintextBytes: number): number {
  return Math.max(1, Math.ceil(plaintextBytes / MAX_FRAME_PLAINTEXT));
}

async function writeAll(
  stream: ReturnType<typeof createWriteStream>,
  buf: Buffer,
  hash: crypto.Hash,
): Promise<number> {
  hash.update(buf);
  await new Promise<void>((resolve, reject) =>
    stream.write(buf, (err) => (err ? reject(err) : resolve())),
  );
  return buf.length;
}

/**
 * Write a complete signed package. `manifest` is frame 0 (segment 0);
 * caller supplies segments in manifest order with precomputed sizes
 * and has already filled manifest frame_range values using
 * segmentFrameCount(). Returns hash + frame index for online serving.
 */
export async function writePackage(opts: {
  path: string;
  header: PackageHeader;
  manifest: unknown;
  packageKey: Buffer;
  signingPrivateKeyB64: string;
  segments: SegmentSource[];
  onProgress?: (bytesWritten: number) => void;
}): Promise<{ sha256: string; frameCount: number; index: FrameIndexEntry[]; bytes: number }> {
  const stream = createWriteStream(opts.path, { flags: 'w' });
  const hash = crypto.createHash('sha256');
  const index: FrameIndexEntry[] = [];
  let offset = 0;
  let seq = 0;
  try {
    const headerJson = Buffer.from(JSON.stringify(opts.header), 'utf8');
    const prefix = Buffer.alloc(8 + 4);
    prefix.write(PACKAGE_MAGIC, 0, 'ascii');
    prefix.writeUInt32BE(headerJson.length, 8);
    offset += await writeAll(stream, prefix, hash);
    offset += await writeAll(stream, headerJson, hash);

    const writeSegment = async (
      segmentId: number,
      type: number,
      plaintextBytes: number,
      chunks: AsyncIterable<Buffer>,
    ) => {
      const totalFrames = segmentFrameCount(plaintextBytes);
      let buffer: Buffer = Buffer.alloc(0);
      let framesWritten = 0;
      const emit = async (plain: Buffer) => {
        framesWritten++;
        const frame = encryptFrame(
          opts.packageKey,
          type,
          seq,
          segmentId,
          plain,
          framesWritten === totalFrames,
        );
        index.push({
          seq,
          offset,
          length: frame.length,
          segmentId,
          type,
        });
        seq++;
        offset += await writeAll(stream, frame, hash);
        opts.onProgress?.(offset);
      };
      for await (const chunk of chunks) {
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
        while (buffer.length >= MAX_FRAME_PLAINTEXT) {
          await emit(buffer.subarray(0, MAX_FRAME_PLAINTEXT));
          buffer = buffer.subarray(MAX_FRAME_PLAINTEXT);
        }
      }
      // Final partial (or the single empty frame for empty segments).
      if (buffer.length > 0 || framesWritten === 0) await emit(buffer);
      if (framesWritten !== totalFrames) {
        throw new Error(
          `Segment ${segmentId}: wrote ${framesWritten} frames, manifest declared ${totalFrames} (plaintext size mismatch)`,
        );
      }
    };

    const manifestJson = Buffer.from(JSON.stringify(opts.manifest), 'utf8');
    await writeSegment(
      0,
      FrameType.MANIFEST,
      manifestJson.length,
      (async function* () {
        yield manifestJson;
      })(),
    );
    for (const segment of opts.segments) {
      await writeSegment(
        segment.segmentId,
        segment.type,
        segment.plaintextBytes,
        segment.chunks(),
      );
    }

    const packageSha256 = hash.digest('hex');
    const signature = signBytes(
      opts.signingPrivateKeyB64,
      Buffer.from(packageSha256, 'hex'),
    );
    const trailerJson = Buffer.from(
      JSON.stringify({
        frame_count: seq,
        package_sha256: packageSha256,
        signature: signature.toString('base64'),
      }),
      'utf8',
    );
    const trailerLen = Buffer.alloc(4);
    trailerLen.writeUInt32BE(trailerJson.length, 0);
    // Trailer itself is outside package_sha256 (§6.1: hash of all
    // preceding bytes).
    await new Promise<void>((resolve, reject) =>
      stream.write(Buffer.concat([trailerLen, trailerJson]), (err) =>
        err ? reject(err) : resolve(),
      ),
    );
    offset += 4 + trailerJson.length;
    await new Promise<void>((resolve, reject) =>
      stream.end((err?: Error | null) => (err ? reject(err) : resolve())),
    );
    return { sha256: packageSha256, frameCount: seq, index, bytes: offset };
  } catch (err) {
    stream.destroy();
    throw err;
  }
}

export async function readPackageHeader(
  path: string,
): Promise<{ header: PackageHeader; headerBytes: number }> {
  const fh = await open(path, 'r');
  try {
    const prefix = Buffer.alloc(12);
    await fh.read(prefix, 0, 12, 0);
    if (prefix.subarray(0, 8).toString('ascii') !== PACKAGE_MAGIC) {
      throw new Error('Not an .ecomate package (bad magic)');
    }
    const headerLen = prefix.readUInt32BE(8);
    if (headerLen <= 0 || headerLen > 1024 * 1024) {
      throw new Error('Invalid package header length');
    }
    const headerBuf = Buffer.alloc(headerLen);
    await fh.read(headerBuf, 0, headerLen, 12);
    const header = JSON.parse(headerBuf.toString('utf8')) as PackageHeader;
    if (header.format !== 'ecomate-migration' || header.format_version !== 1) {
      throw new Error(
        `Unsupported package format ${header.format} v${header.format_version}`,
      );
    }
    return { header, headerBytes: 12 + headerLen };
  } finally {
    await fh.close();
  }
}

/** Scan frame offsets without decrypting. Stops at the trailer. */
export async function indexPackageFrames(
  path: string,
): Promise<{ header: PackageHeader; headerBytes: number; index: FrameIndexEntry[]; trailerOffset: number }> {
  const { header, headerBytes } = await readPackageHeader(path);
  const { size } = await stat(path);
  const fh = await open(path, 'r');
  const index: FrameIndexEntry[] = [];
  let offset = headerBytes;
  try {
    for (;;) {
      // Trailer detection: remaining bytes parse as u32 len + JSON
      // exactly consuming the file. Frames are tried first by seq
      // continuity; simplest robust check: peek 30B frame header and
      // validate seq/segment/plausible length against file size.
      const head = Buffer.alloc(FRAME_HEADER_BYTES);
      const { bytesRead } = await fh.read(head, 0, FRAME_HEADER_BYTES, offset);
      if (bytesRead < 4) throw new Error('Truncated package');
      const maybeTrailerLen = head.readUInt32BE(0);
      if (offset + 4 + maybeTrailerLen === size && maybeTrailerLen < 65536) {
        const trailerBuf = Buffer.alloc(maybeTrailerLen);
        await fh.read(trailerBuf, 0, maybeTrailerLen, offset + 4);
        try {
          const trailer = JSON.parse(trailerBuf.toString('utf8'));
          if (trailer.package_sha256 && trailer.signature) {
            return { header, headerBytes, index, trailerOffset: offset };
          }
        } catch {
          /* not the trailer; fall through to frame parse */
        }
      }
      if (bytesRead < FRAME_HEADER_BYTES) throw new Error('Truncated frame');
      const plaintextLen = head.readUInt32BE(14);
      if (plaintextLen > MAX_FRAME_PLAINTEXT) {
        throw new Error(`Frame at ${offset} exceeds 4MiB plaintext cap`);
      }
      const length = FRAME_HEADER_BYTES + plaintextLen + 16;
      if (offset + length > size) throw new Error('Truncated frame body');
      index.push({
        seq: Number(head.readBigUInt64BE(2)),
        offset,
        length,
        segmentId: head.readUInt32BE(10),
        type: head.readUInt8(0),
      });
      offset += length;
    }
  } finally {
    await fh.close();
  }
}

export async function readFrameBytes(
  path: string,
  entry: FrameIndexEntry,
): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(entry.length);
    await fh.read(buf, 0, entry.length, entry.offset);
    return buf;
  } finally {
    await fh.close();
  }
}

export async function readByteRange(
  path: string,
  start: number,
  length: number,
): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * Verify trailer hash + Ed25519 signature (§6.1/§6.4). Must pass
 * before anything is applied; failure rejects the package whole.
 */
export async function verifyPackage(
  path: string,
): Promise<{ header: PackageHeader; frameCount: number; packageSha256: string }> {
  const { header, index, trailerOffset } = await indexPackageFrames(path);
  const { size } = await stat(path);
  const fh = await open(path, 'r');
  let trailer: { frame_count: number; package_sha256: string; signature: string };
  try {
    const lenBuf = Buffer.alloc(4);
    await fh.read(lenBuf, 0, 4, trailerOffset);
    const trailerLen = lenBuf.readUInt32BE(0);
    if (trailerOffset + 4 + trailerLen !== size) {
      throw new Error('Package has trailing bytes after trailer');
    }
    const trailerBuf = Buffer.alloc(trailerLen);
    await fh.read(trailerBuf, 0, trailerLen, trailerOffset + 4);
    trailer = JSON.parse(trailerBuf.toString('utf8'));
  } finally {
    await fh.close();
  }
  if (trailer.frame_count !== index.length) {
    throw new Error(
      `Trailer frame_count ${trailer.frame_count} != actual ${index.length}`,
    );
  }
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const rs = createReadStream(path, { start: 0, end: trailerOffset - 1 });
    rs.on('data', (chunk) => hash.update(chunk as Buffer));
    rs.on('end', resolve);
    rs.on('error', reject);
  });
  const actual = hash.digest('hex');
  if (actual !== trailer.package_sha256) {
    throw new Error('Package hash mismatch — file is corrupted or tampered');
  }
  const ok = verifyBytes(
    header.signing.public_key_b64,
    Buffer.from(trailer.package_sha256, 'hex'),
    Buffer.from(trailer.signature, 'base64'),
  );
  if (!ok) throw new Error('Package signature verification failed');
  return { header, frameCount: index.length, packageSha256: actual };
}
