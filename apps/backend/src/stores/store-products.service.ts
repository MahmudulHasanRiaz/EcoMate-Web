/**
 * Store product assignment, remote import, sync-center reads
 * (Phase 7 integrator) — backs the WS-D admin UI shapes on WS-A data.
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StoresService } from './stores.service';
import { ProviderRegistryService } from './providers/provider-registry.service';
import { StoreDataService } from './store-data.service';
import { StoreSyncService } from './sync/store-sync.service';

const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'product';

@Injectable()
export class StoreProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly registry: ProviderRegistryService,
    private readonly data: StoreDataService,
    private readonly sync: StoreSyncService,
  ) {}
  private get db(): any { return this.prisma as any; }

  async listProducts(storeId: string, query: { search?: string; syncState?: string; page?: string; perPage?: string }) {
    await this.stores.mustFind(storeId, { licensed: true });
    const page = Math.max(1, Number(query.page) || 1);
    const perPage = Math.min(100, Math.max(1, Number(query.perPage) || 20));
    const where: any = {};
    if (query.search) where.OR = [
      { name: { contains: query.search, mode: 'insensitive' } },
      { sku: { contains: query.search, mode: 'insensitive' } },
    ];
    const [products, total, mappings] = await Promise.all([
      this.prisma.product.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * perPage, take: perPage,
        select: { id: true, name: true, sku: true, status: true, isActive: true, basePrice: true, salePrice: true },
      }),
      this.prisma.product.count({ where }),
      this.db.externalStoreProduct.findMany({ where: { storeId } }),
    ]);
    const byProduct = new Map<string, any>(mappings.map((m: any) => [m.productId, m]));
    const counts = { synced: 0, failed: 0, pending: 0 };
    for (const m of mappings) {
      if (!m.assigned) continue;
      if (m.syncState === 'synced') counts.synced += 1;
      else if (m.syncState === 'failed') counts.failed += 1;
      else counts.pending += 1;
    }
    let rows = products.map((p: any) => {
      const m = byProduct.get(p.id);
      return {
        ...p, basePrice: String(p.basePrice), salePrice: p.salePrice ? String(p.salePrice) : null,
        assigned: !!m?.assigned, mapped: !!m?.externalProductId,
        syncState: m?.assigned ? m.syncState : 'pending',
        reason: m?.lastError ?? undefined,
      };
    });
    if (query.syncState) rows = rows.filter((r: any) => r.syncState === query.syncState);
    return { data: rows, counts, meta: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) } };
  }

  async setAvailability(storeId: string, productId: string, available: boolean) {
    await this.stores.mustFind(storeId, { licensed: true });
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
    const mapping = await this.data.saveMapping(storeId, productId, { assigned: available });
    return { storeId, productId, available: mapping.assigned };
  }

  async syncProduct(storeId: string, productId: string, actorId?: string) {
    await this.setAvailability(storeId, productId, true);
    return this.sync.trigger(storeId, 'PRODUCT', 'MANUAL', actorId, { productId });
  }

  async importCatalog(storeId: string, query: { page?: string; pageSize?: string; search?: string }) {
    const store = await this.stores.mustFind(storeId, { licensed: true });
    const adapter = this.registry.get(store.kind);
    const credentials = await this.stores.loadSecrets(storeId).catch(() => null);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    if (!adapter?.importCatalog || !credentials) {
      return { data: [], meta: { total: 0, page, perPage: pageSize, totalPages: 1 }, configured: false };
    }
    const { items, total } = await adapter.importCatalog({ store, credentials, page, pageSize, search: query.search });
    const mappings = await this.db.externalStoreProduct.findMany({ where: { storeId } });
    const byExternal = new Map(mappings.filter((m: any) => m.externalProductId).map((m: any) => [m.externalProductId, m]));
    const skus = items.map((i) => i.sku).filter(Boolean) as string[];
    const skuProducts = skus.length
      ? await this.prisma.product.findMany({ where: { sku: { in: skus } }, select: { id: true, name: true, sku: true } })
      : [];
    const bySku = new Map(skuProducts.map((p: any) => [String(p.sku).toLowerCase(), p]));
    const data = items.map((i) => {
      const linked = byExternal.get(i.remoteId);
      const match = i.sku ? bySku.get(i.sku.toLowerCase()) : undefined;
      return {
        ...i, alreadyLinked: !!linked,
        match: match ? { productId: match.id, productName: match.name, kind: 'sku' } : null,
      };
    });
    return { data, meta: { total, page, perPage: pageSize, totalPages: total ? Math.max(1, Math.ceil(total / pageSize)) : page } };
  }

  /** Import decisions: create/link/skip. Runs inline (bounded page of
   *  decisions from the UI) and records mapping + assignment. */
  async startImport(storeId: string, body: any) {
    const store = await this.stores.mustFind(storeId, { licensed: true });
    const decisions: any[] = Array.isArray(body?.decisions) ? body.decisions.slice(0, 100) : [];
    if (!decisions.length) throw new BadRequestException('decisions must be a non-empty array');
    const catalog = await this.importCatalog(storeId, { page: '1', pageSize: '100' });
    const byRemote = new Map<string, any>((catalog.data as any[]).map((i: any) => [i.remoteId, i] as [string, any]));
    let created = 0, linked = 0, skipped = 0, failed = 0;
    for (const d of decisions) {
      try {
        if (d.action === 'skip') { skipped += 1; continue; }
        const remote = byRemote.get(String(d.remoteId));
        if (d.action === 'link') {
          if (!d.productId) { failed += 1; continue; }
          await this.data.saveMapping(storeId, d.productId, { externalProductId: String(d.remoteId), assigned: true });
          linked += 1; continue;
        }
        if (!remote || remote.unsupportedType) { failed += 1; continue; }
        if (remote.alreadyLinked) { skipped += 1; continue; }
        let slug = slugify(remote.name);
        const clash = await this.prisma.product.findUnique({ where: { slug }, select: { id: true } });
        if (clash) slug = `${slug}-${store.kind.toLowerCase()}-${remote.remoteId}`;
        const product = await this.prisma.product.create({
          data: {
            name: remote.name, slug, sku: remote.sku ?? null,
            description: body.skipImages ? remote.description ?? null : remote.description ?? null,
            basePrice: remote.regularPrice ?? remote.salePrice ?? 0,
            salePrice: remote.salePrice && remote.regularPrice && remote.salePrice < remote.regularPrice ? remote.salePrice : null,
            effectivePrice: remote.salePrice ?? remote.regularPrice ?? 0,
            images: body.skipImages ? [] : (remote.images ?? (remote.imageUrl ? [remote.imageUrl] : [])),
            isActive: body.publishMode === 'active',
            status: body.publishMode === 'active' ? 'active' : 'draft',
            managedStockQuantity: body.stockTick ? Math.max(0, remote.stockQuantity ?? 0) : 0,
          },
        });
        await this.data.saveMapping(storeId, product.id, { externalProductId: remote.remoteId, assigned: true, syncState: 'synced', lastSyncedAt: new Date() });
        created += 1;
      } catch {
        failed += 1;
      }
    }
    return { storeId, created, linked, skipped, failed };
  }

  // ── Sync center (all licensed stores) ─────────────────────────────
  async allRuns() {
    const kinds = this.stores.licensedKinds();
    const runs = await this.db.storeSyncRun.findMany({
      where: { store: { kind: { in: kinds } } },
      include: { store: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return runs.map((r: any) => ({
      id: r.id, scope: r.scope, status: r.status, triggerType: r.trigger,
      storeId: r.storeId, storeName: r.store?.name,
      createdCount: r.succeededCount, updatedCount: 0,
      skippedCount: r.skippedCount, failedCount: r.failedCount, totalCount: r.totalCount,
      startedAt: r.startedAt ?? r.createdAt, finishedAt: r.finishedAt,
    }));
  }

  async runItems(runId: string) {
    const logs = await this.db.storeSyncLog.findMany({ where: { runId }, orderBy: { createdAt: 'asc' }, take: 500 });
    return logs.map((l: any) => ({
      id: l.id, objectType: l.scope ?? 'sync', status: l.level === 'error' ? 'failed' : l.level,
      reason: l.message,
    }));
  }

  async issues(status?: string) {
    const kinds = this.stores.licensedKinds();
    const rows = await this.db.storeSyncIssue.findMany({
      where: { store: { kind: { in: kinds } }, ...(status ? { status } : {}) },
      include: { store: { select: { name: true } } },
      orderBy: { lastSeenAt: 'desc' }, take: 100,
    });
    return rows.map((r: any) => ({ ...r, storeName: r.store?.name, store: undefined }));
  }

  async setIssueStatus(id: string, status: 'RESOLVED' | 'IGNORED') {
    const row = await this.db.storeSyncIssue.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Issue not found');
    return this.db.storeSyncIssue.update({ where: { id }, data: { status } });
  }

  async attempts(status?: string) {
    const kinds = this.stores.licensedKinds();
    const runs = await this.db.storeSyncRun.findMany({
      where: { store: { kind: { in: kinds } }, status: status === 'FAILED' ? 'FAILED' : { in: ['FAILED', 'PARTIAL'] } },
      include: { store: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return runs.map((r: any) => ({
      id: r.id, storeId: r.storeId, storeName: r.store?.name,
      objectType: r.scope, objectKey: r.id, attemptNo: 1, status: r.status,
      errorMessage: r.error, nextRetryAt: null, createdAt: r.createdAt,
    }));
  }

  async retryAttempt(runId: string, actorId?: string) {
    const run = await this.db.storeSyncRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Sync run not found');
    return this.sync.trigger(run.storeId, run.scope, 'RETRY', actorId);
  }

  async ignoreAttempt(runId: string) {
    const run = await this.db.storeSyncRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Sync run not found');
    if (!['FAILED', 'PARTIAL'].includes(run.status)) return run;
    return this.db.storeSyncRun.update({ where: { id: runId }, data: { status: 'CANCELLED' } });
  }
}
