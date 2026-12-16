/**
 * Store data helpers (Phase 7 integrator): product mappings, webhook
 * delivery claims, sync issues, credential merge-persist. Credentials
 * live ONLY in ExternalStoreCredential (WS-A store); mergeCredentials
 * appends a new encrypted row like rotation, never a second store.
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../common/utils/encryption';

@Injectable()
export class StoreDataService {
  private readonly logger = new Logger(StoreDataService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}
  private get db(): any { return this.prisma as any; }

  async claimDelivery(storeId: string, deliveryId: string, topic?: string): Promise<boolean> {
    try {
      await this.db.storeWebhookDelivery.create({ data: { storeId, deliveryId, topic: topic ?? null } });
      return true;
    } catch (err: any) {
      if (err?.code === 'P2002') return false; // already claimed
      throw err;
    }
  }

  async getMapping(storeId: string, productId: string) {
    return this.db.externalStoreProduct.findUnique({
      where: { storeId_productId: { storeId, productId } },
    });
  }

  async saveMapping(storeId: string, productId: string, patch: Record<string, unknown>) {
    return this.db.externalStoreProduct.upsert({
      where: { storeId_productId: { storeId, productId } },
      create: { storeId, productId, assigned: true, ...patch },
      update: patch,
    });
  }

  /** Assigned products with EcoMate product+variants for push sync. */
  async assignedProducts(storeId: string, productId?: string) {
    const mappings = await this.db.externalStoreProduct.findMany({
      where: { storeId, assigned: true, ...(productId ? { productId } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    if (!mappings.length) return [];
    const products = await this.prisma.product.findMany({
      where: { id: { in: mappings.map((m: any) => m.productId) } },
      include: { variants: { include: { attributeValues: { include: { attributeValue: { include: { attribute: true } } } } } }, category: true },
    });
    const byId = new Map(products.map((p: any) => [p.id, p]));
    return mappings
      .filter((m: any) => byId.has(m.productId))
      .map((m: any) => ({ mapping: m, product: byId.get(m.productId) }));
  }

  async markMapping(storeId: string, productId: string, ok: boolean, error?: string) {
    await this.db.externalStoreProduct.updateMany({
      where: { storeId, productId },
      data: ok
        ? { syncState: 'synced', lastError: null, lastSyncedAt: new Date() }
        : { syncState: 'failed', lastError: (error ?? 'sync failed').slice(0, 1000) },
    }).catch(() => null);
  }

  async raiseIssue(storeId: string, code: string, objectType: string, objectKey: string, message: string) {
    try {
      const existing = await this.db.storeSyncIssue.findUnique({
        where: { storeId_code_objectType_objectKey: { storeId, code, objectType, objectKey } },
      });
      if (existing) {
        await this.db.storeSyncIssue.update({
          where: { id: existing.id },
          data: {
            message: message.slice(0, 2000), lastSeenAt: new Date(),
            occurrences: { increment: 1 },
            ...(existing.status === 'RESOLVED' ? { status: 'OPEN' } : {}),
          },
        });
      } else {
        await this.db.storeSyncIssue.create({
          data: { storeId, code, objectType, objectKey, message: message.slice(0, 2000) },
        });
      }
    } catch (err) {
      this.logger.warn(`raiseIssue failed: ${(err as Error).message}`);
    }
  }

  /** Merge fields into the stored credential payload (e.g. generated
   *  Woo webhook secret). Append-only row, same encryption. */
  async mergeCredentials(storeId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const row = await this.db.externalStoreCredential.findFirst({
      where: { storeId }, orderBy: { rotatedAt: 'desc' },
    });
    const current = row ? JSON.parse(this.encryption.decrypt(row.credentialsEnc)) : {};
    const next = { ...current, ...patch };
    await this.db.externalStoreCredential.create({
      data: {
        storeId,
        credentialsEnc: this.encryption.encrypt(JSON.stringify(next)),
        keyFingerprint: createHash('sha256').update(Object.keys(next).sort().join(',')).digest('hex').slice(0, 16),
      },
    });
    return next;
  }
}
