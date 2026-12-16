/**
 * Stores service — Sales Channels core (Phase 7 WS-A).
 *
 * MT `stores/stores.service.ts` (65KB with SaaS binding/entitlements)
 * reduced to the single-tenant BYO core: channel CRUD, settings merge,
 * write-only encrypted credentials (AES-256-GCM via the global
 * EncryptionService, LICENSE_ENCRYPTION_KEY), masked reads, soft
 * disconnect, health/test-connection through the adapter registry.
 *
 * Licence: class gate `admin_stores` on the controller; the per-kind
 * micro (admin_woocommerce_stores / admin_shopify_stores /
 * admin_custom_stores) is enforced here because kind is data — the
 * Phase 6 Inbox pattern. Unlicensed kinds are hidden from list and
 * refused on write/sync/test with 403.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../common/utils/encryption';
import {
  DEFAULT_SYNC_DIRECTION,
  DEFAULT_SYNC_SCOPE,
  STORE_KIND_FEATURE,
  STORE_KINDS,
  isStoreKind,
  normaliseStoreDomain,
  type StoreKind,
} from './store.constants';
import { storesEnabled } from './store-flags';
import { ProviderRegistryService } from './providers/provider-registry.service';
import type {
  CreateStoreDto,
  TestConnectionDto,
  UpdateStoreDto,
} from './dto/stores.dto';

/** Masked, API-safe view. Credential VALUES never appear — key names only. */
export interface StoreView {
  id: string;
  kind: string;
  name: string;
  domain: string | null;
  domainNormalised: string | null;
  productsCount: number;
  ordersToday: number;
  openIssues: number;
  providerStoreId: string | null;
  status: string;
  healthState: string;
  autoSyncEnabled: boolean;
  logoUrl: string | null;
  settings: Record<string, unknown>;
  syncScope: Record<string, unknown>;
  syncDirection: Record<string, unknown>;
  pluginVersion: string | null;
  capabilities: Record<string, unknown> | null;
  lastSyncAt: Date | null;
  lastHealthCheckAt: Date | null;
  lastError: string | null;
  /** Adapter registered for this kind (WS-B/C) AND credentials present. */
  configured: boolean;
  adapterRegistered: boolean;
  hasCredentials: boolean;
  credentialKeys: string[];
  credentialsUpdatedAt: Date | null;
  feature: string;
  licensed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class StoresService {
  private readonly logger = new Logger(StoresService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly registry: ProviderRegistryService,
    private readonly features: FeatureFlagsService,
  ) {}

  private get db(): any {
    return this.prisma as any;
  }

  assertEnabled(): void {
    if (!storesEnabled()) {
      throw new ForbiddenException('Third-party stores are disabled');
    }
  }

  /** Per-kind micro gate. Throws 403 naming the missing feature. */
  assertKindLicensed(kind: string): void {
    if (!isStoreKind(kind)) throw new BadRequestException(`Unknown store kind: ${kind}`);
    const feature = STORE_KIND_FEATURE[kind];
    if (!this.features.canUse(feature)) {
      throw new ForbiddenException(
        `Store kind ${kind} is not included in your current plan (${feature})`,
      );
    }
  }

  licensedKinds(): StoreKind[] {
    return STORE_KINDS.filter((k) => this.features.canUse(STORE_KIND_FEATURE[k]));
  }

  // ── Reads ──────────────────────────────────────────────────────────

  async list(): Promise<{ stores: StoreView[]; licensedKinds: StoreKind[] }> {
    this.assertEnabled();
    const kinds = this.licensedKinds();
    const rows = kinds.length
      ? await this.db.externalStore.findMany({
          where: { kind: { in: kinds } },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    return {
      stores: await Promise.all(rows.map((r: any) => this.toView(r))),
      licensedKinds: kinds,
    };
  }

  async get(id: string): Promise<StoreView> {
    this.assertEnabled();
    return this.toView(await this.mustFind(id, { licensed: true }));
  }

  /** Summary for the admin landing/status strip (WS-D). */
  async status() {
    this.assertEnabled();
    const { stores, licensedKinds } = await this.list();
    const byStatus: Record<string, number> = {};
    for (const s of stores) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
    return {
      enabled: true,
      licensedKinds,
      adapterKinds: this.registry.registeredKinds(),
      total: stores.length,
      connected: stores.filter((s) => s.status === 'CONNECTED').length,
      configured: stores.filter((s) => s.configured).length,
      byStatus,
      stores,
    };
  }

  async health(id: string) {
    this.assertEnabled();
    const store = await this.mustFind(id, { licensed: true });
    const latest = await this.db.externalStoreHealthCheck.findFirst({
      where: { storeId: id },
      orderBy: { checkedAt: 'desc' },
    });
    return {
      storeId: id,
      status: store.status,
      healthState: store.healthState,
      lastHealthCheckAt: store.lastHealthCheckAt,
      lastSyncAt: store.lastSyncAt,
      lastError: store.lastError,
      latestCheck: latest ?? null,
    };
  }

  // ── Writes ─────────────────────────────────────────────────────────

  async create(dto: CreateStoreDto, actorId?: string): Promise<StoreView> {
    this.assertEnabled();
    this.assertKindLicensed(dto.kind);
    const credDomain = (dto.credentials?.shop ?? dto.credentials?.baseUrl) as string | undefined;
    const domainNormalised = normaliseStoreDomain(dto.domain ?? credDomain);
    if (domainNormalised) {
      const existing = await this.db.externalStore.findFirst({
        where: { kind: dto.kind, domainNormalised },
      });
      if (existing) {
        throw new ConflictException(
          `A ${dto.kind} store for ${domainNormalised} already exists (${existing.id}); reconnect it instead of creating a duplicate`,
        );
      }
    }
    const settings = this.mergeSettings({}, dto.settings, undefined);
    const store = await this.db.externalStore.create({
      data: {
        kind: dto.kind,
        name: dto.name.trim(),
        domainNormalised,
        providerStoreId: dto.providerStoreId ?? null,
        // PENDING until a probe proves the connection — never fake CONNECTED.
        status: 'PENDING',
        healthState: 'DISCONNECTED',
        autoSyncEnabled: dto.autoSyncEnabled ?? true,
        settings,
      },
    });
    if (dto.credentials && Object.keys(dto.credentials).length > 0) {
      await this.storeCredentialRow(store.id, dto.credentials, actorId);
    }
    return this.toView(store);
  }

  async update(id: string, dto: UpdateStoreDto): Promise<StoreView> {
    this.assertEnabled();
    const store = await this.mustFind(id, { licensed: true });
    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.domain !== undefined) {
      const domainNormalised = normaliseStoreDomain(dto.domain);
      if (domainNormalised && domainNormalised !== store.domainNormalised) {
        const clash = await this.db.externalStore.findFirst({
          where: { kind: store.kind, domainNormalised, id: { not: id } },
        });
        if (clash) {
          throw new ConflictException(
            `A ${store.kind} store for ${domainNormalised} already exists (${clash.id})`,
          );
        }
      }
      data.domainNormalised = domainNormalised;
    }
    if (dto.providerStoreId !== undefined) data.providerStoreId = dto.providerStoreId;
    if (dto.autoSyncEnabled !== undefined) data.autoSyncEnabled = dto.autoSyncEnabled;
    if (dto.logoUrl !== undefined) data.logoUrl = dto.logoUrl || null;
    data.settings = this.mergeSettings(store.settings ?? {}, dto.settings, dto);
    const updated = await this.db.externalStore.update({ where: { id }, data });
    return this.toView(updated);
  }

  /** Soft disconnect (MT BR-09): row, credentials and history retained. */
  async disconnect(id: string): Promise<StoreView> {
    this.assertEnabled();
    await this.mustFind(id, { licensed: true });
    const updated = await this.db.externalStore.update({
      where: { id },
      data: { status: 'DISCONNECTED', healthState: 'DISCONNECTED', autoSyncEnabled: false },
    });
    return this.toView(updated);
  }

  /** Reconnect a retained row: back to PENDING until re-probed. */
  async reconnect(
    id: string,
    credentials?: Record<string, unknown>,
    actorId?: string,
  ): Promise<StoreView> {
    this.assertEnabled();
    await this.mustFind(id, { licensed: true });
    if (credentials && Object.keys(credentials).length > 0) {
      await this.storeCredentialRow(id, credentials, actorId);
    }
    const updated = await this.db.externalStore.update({
      where: { id },
      data: { status: 'PENDING', autoSyncEnabled: true },
    });
    return this.toView(updated);
  }

  // ── Credentials (write-only) ───────────────────────────────────────

  async rotateCredentials(
    id: string,
    credentials: Record<string, unknown>,
    actorId?: string,
  ): Promise<StoreView> {
    this.assertEnabled();
    const store = await this.mustFind(id, { licensed: true });
    if (!credentials || Object.keys(credentials).length === 0) {
      throw new BadRequestException('credentials must be a non-empty object');
    }
    await this.storeCredentialRow(id, credentials, actorId);
    // New secrets are unproven: a CONNECTED store drops back to PENDING
    // until test-connection passes with them (MT stale-token rule).
    const updated =
      store.status === 'CONNECTED' || store.status === 'AUTH_FAILED'
        ? await this.db.externalStore.update({
            where: { id },
            data: { status: 'PENDING', lastError: null },
          })
        : store;
    return this.toView(updated);
  }

  private async storeCredentialRow(
    storeId: string,
    credentials: Record<string, unknown>,
    actorId?: string,
  ) {
    if (!this.encryption.isConfigured()) {
      throw new BadRequestException(
        'LICENSE_ENCRYPTION_KEY is not configured; store credentials cannot be saved safely',
      );
    }
    return this.db.externalStoreCredential.create({
      data: {
        storeId,
        credentialsEnc: this.encryption.encrypt(JSON.stringify(credentials)),
        // Non-secret fingerprint of the key SET (rotation visibility only).
        keyFingerprint: createHash('sha256')
          .update(Object.keys(credentials).sort().join(','))
          .digest('hex')
          .slice(0, 16),
        rotatedById: actorId ?? null,
      },
    });
  }

  /**
   * Decrypted credentials for adapter use ONLY (WS-B/C, sync processor).
   * Never expose through a controller. Null = unconfigured store.
   */
  async loadSecrets(storeId: string): Promise<Record<string, unknown> | null> {
    const row = await this.db.externalStoreCredential.findFirst({
      where: { storeId },
      orderBy: { rotatedAt: 'desc' },
    });
    if (!row) return null;
    try {
      return JSON.parse(this.encryption.decrypt(row.credentialsEnc));
    } catch {
      throw new BadRequestException('Stored credentials cannot be decrypted');
    }
  }

  // ── Test connection / health ───────────────────────────────────────

  async testConnection(id: string, dto: TestConnectionDto) {
    this.assertEnabled();
    const store = await this.mustFind(id, { licensed: true });
    const adapter = this.registry.get(store.kind);
    const override =
      dto.credentials && Object.keys(dto.credentials).length > 0
        ? dto.credentials
        : null;
    const credentials = override ?? (await this.loadSecrets(id));

    if (!adapter || !credentials) {
      // Graceful unconfigured: a state, not an error (config-gated rule).
      const reason = !adapter ? 'adapter_not_configured' : 'credentials_missing';
      await this.recordHealth(id, {
        state: 'DISCONNECTED',
        reason,
        reachable: false,
        authenticated: false,
        permissionsOk: false,
      });
      return {
        ok: false, configured: false, reason,
        reachable: false, authenticated: false, permissionsOk: false, webhooksOk: false,
        store: await this.toView(store),
      };
    }

    const result = await adapter.testConnection({ store, credentials });
    const now = new Date();
    if (result.ok) {
      // Override-credential probes prove the payload, not the stored row:
      // only a stored-credential success flips the store CONNECTED.
      const updated = override
        ? store
        : await this.db.externalStore.update({
            where: { id },
            data: {
              status: 'CONNECTED',
              healthState: 'HEALTHY',
              providerStoreId: result.providerStoreId ?? store.providerStoreId,
              pluginVersion: result.pluginVersion ?? store.pluginVersion,
              capabilities: result.capabilities ?? store.capabilities,
              lastHealthCheckAt: now,
              lastError: null,
            },
          });
      await this.recordHealth(id, {
        state: 'HEALTHY',
        reason: override ? 'override_probe_ok' : 'probe_ok',
        reachable: true,
        authenticated: true,
        permissionsOk: true,
      });
      return {
        ok: true, configured: true, reachable: true, authenticated: true,
        permissionsOk: true, webhooksOk: true,
        providerStoreId: result.providerStoreId,
        capabilities: result.capabilities ?? null,
        store: await this.toView(updated),
      };
    }

    const authFailed = result.errorCode === 'auth_failed';
    const updated = override
      ? store
      : await this.db.externalStore.update({
          where: { id },
          data: {
            status: authFailed ? 'AUTH_FAILED' : 'ATTENTION_REQUIRED',
            healthState: 'ERROR',
            lastHealthCheckAt: now,
            lastError: result.message ?? result.errorCode ?? 'Connection test failed',
          },
        });
    await this.recordHealth(id, {
      state: 'ERROR',
      reason: result.errorCode ?? 'probe_failed',
      reachable: !authFailed,
      authenticated: false,
      permissionsOk: false,
      detail: result.message ? { message: result.message } : undefined,
    });
    return {
      ok: false,
      configured: true,
      reason: result.errorCode ?? 'probe_failed',
      message: result.message,
      store: await this.toView(updated),
    };
  }

  private async recordHealth(
    storeId: string,
    input: {
      state: string;
      reason?: string;
      reachable: boolean;
      authenticated: boolean;
      permissionsOk: boolean;
      detail?: Record<string, unknown>;
    },
  ) {
    try {
      await this.db.externalStoreHealthCheck.create({
        data: { storeId, ...input, detail: input.detail ?? undefined },
      });
    } catch (err) {
      this.logger.warn(`health check write failed store=${storeId}: ${(err as Error).message}`);
    }
  }

  // ── Internals ──────────────────────────────────────────────────────

  async mustFind(id: string, opts: { licensed?: boolean } = {}): Promise<any> {
    const store = await this.db.externalStore.findUnique({ where: { id } });
    if (!store) throw new NotFoundException(`Store ${id} not found`);
    if (opts.licensed) this.assertKindLicensed(store.kind);
    return store;
  }

  private mergeSettings(
    current: Record<string, unknown>,
    patch?: Record<string, unknown>,
    dto?: UpdateStoreDto,
  ): Record<string, unknown> {
    const settings: Record<string, unknown> = { ...current, ...(patch ?? {}) };
    if (dto?.syncScope) {
      settings.syncScope = {
        ...DEFAULT_SYNC_SCOPE,
        ...((current.syncScope as object) ?? {}),
        ...dto.syncScope,
      };
      if (!settings.initialSyncPolicy) settings.initialSyncPolicy = 'adopt_existing';
    }
    if (dto?.syncDirection) {
      settings.syncDirection = {
        ...DEFAULT_SYNC_DIRECTION,
        ...((current.syncDirection as object) ?? {}),
        ...dto.syncDirection,
      };
    }
    if (dto?.initialSyncPolicy) settings.initialSyncPolicy = dto.initialSyncPolicy;
    return settings;
  }

  async toView(store: any): Promise<StoreView> {
    const cred = await this.db.externalStoreCredential.findFirst({
      where: { storeId: store.id },
      orderBy: { rotatedAt: 'desc' },
      select: { id: true, rotatedAt: true, credentialsEnc: true },
    });
    let credentialKeys: string[] = [];
    if (cred) {
      try {
        credentialKeys = Object.keys(
          JSON.parse(this.encryption.decrypt(cred.credentialsEnc)),
        ).sort();
      } catch {
        credentialKeys = []; // undecryptable: report presence, never throw on read
      }
    }
    const settings = (store.settings ?? {}) as Record<string, unknown>;
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const countSafe = async (fn: () => Promise<number>) => {
      try { return await fn(); } catch { return 0; }
    };
    const [productsCount, ordersToday, openIssues] = await Promise.all([
      countSafe(() => this.db.externalStoreProduct.count({ where: { storeId: store.id, assigned: true } })),
      countSafe(() => this.db.order.count({ where: { externalStoreId: store.id, createdAt: { gte: startOfDay } } })),
      countSafe(() => this.db.storeSyncIssue.count({ where: { storeId: store.id, status: 'OPEN' } })),
    ]);
    const adapterRegistered = this.registry.has(store.kind);
    return {
      id: store.id,
      kind: store.kind,
      name: store.name,
      domain: store.domainNormalised ?? null,
      domainNormalised: store.domainNormalised ?? null,
      productsCount, ordersToday, openIssues,
      providerStoreId: store.providerStoreId ?? null,
      status: store.status,
      healthState: store.healthState,
      autoSyncEnabled: store.autoSyncEnabled,
      logoUrl: store.logoUrl ?? null,
      settings,
      syncScope: { ...DEFAULT_SYNC_SCOPE, ...((settings.syncScope as object) ?? {}) },
      syncDirection: {
        ...DEFAULT_SYNC_DIRECTION,
        ...((settings.syncDirection as object) ?? {}),
      },
      pluginVersion: store.pluginVersion ?? null,
      capabilities: store.capabilities ?? null,
      lastSyncAt: store.lastSyncAt ?? null,
      lastHealthCheckAt: store.lastHealthCheckAt ?? null,
      lastError: store.lastError ?? null,
      configured: adapterRegistered && !!cred,
      adapterRegistered,
      hasCredentials: !!cred,
      credentialKeys,
      credentialsUpdatedAt: cred?.rotatedAt ?? null,
      feature: isStoreKind(store.kind) ? STORE_KIND_FEATURE[store.kind] : '',
      licensed: isStoreKind(store.kind)
        ? this.features.canUse(STORE_KIND_FEATURE[store.kind])
        : false,
      createdAt: store.createdAt,
      updatedAt: store.updatedAt,
    };
  }
}
