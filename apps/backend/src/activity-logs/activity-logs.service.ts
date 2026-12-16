import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface ActivityRecordInput {
  actorUserId?: string | null;
  actorName: string;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: string;
  category: string;
  entityType?: string | null;
  entityId?: string | null;
  entityLabel?: string | null;
  summary: string;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ActivityQuery {
  search?: string;
  actorUserId?: string;
  category?: string;
  entityType?: string;
  from?: string;
  to?: string;
  page?: number;
  perPage?: number;
}

/** Retention: rows older than this are pruned opportunistically on write. */
export const ACTIVITY_LOG_RETENTION_DAYS = 180;

const SENSITIVE_KEY =
  /(password|passwd|secret|token|otp|pin|cvv|card|api[-_]?key|authorization|cookie|credential|private)/i;

/** Redact + cap a request body before it is stored as log metadata. */
export function sanitizeMetadata(
  body: unknown,
  depth = 0,
): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (Object.keys(out).length >= 40) break;
    if (SENSITIVE_KEY.test(key)) {
      out[key] = '[redacted]';
    } else if (
      value === null ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = value;
    } else if (typeof value === 'string') {
      out[key] = value.length > 200 ? `${value.slice(0, 200)}…` : value;
    } else if (Array.isArray(value)) {
      out[key] = `[${value.length} items]`;
    } else if (depth < 1) {
      out[key] = sanitizeMetadata(value, depth + 1);
    } else {
      out[key] = '[object]';
    }
  }
  return Object.keys(out).length ? out : null;
}

const CATEGORY_BY_SEGMENT: Record<string, string> = {
  orders: 'Orders',
  'order-status': 'Orders',
  products: 'Products',
  inventory: 'Inventory',
  warehouses: 'Inventory',
  settings: 'Settings',
  'system-settings': 'Settings',
  'smtp-settings': 'Settings',
  'auth-settings': 'Settings',
  users: 'Users',
  employees: 'HR',
  customers: 'Customers',
  payments: 'Payments',
  gateways: 'Payments',
  refunds: 'Payments',
  coupons: 'Marketing',
  marketing: 'Marketing',
  dispatch: 'Dispatch',
  courier: 'Courier',
  auth: 'Auth',
};

export function categorizePath(path: string): string {
  const seg = path.replace(/^\/?api\//, '').replace(/^\//, '').split('/')[0] ?? '';
  return CATEGORY_BY_SEGMENT[seg] ?? 'Admin';
}

const VERB: Record<string, string> = {
  POST: 'Created',
  PATCH: 'Updated',
  PUT: 'Updated',
  DELETE: 'Deleted',
};

/** Human summary like "Updated orders · status → Delivered". */
export function summarize(
  method: string,
  path: string,
  body: unknown,
): { action: string; category: string; entityType: string; entityId: string | null; summary: string } {
  const clean = path.replace(/^\/?api\//, '').replace(/^\//, '').split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  const entityType = parts[0] ?? 'admin';
  const entityId =
    parts.find((p) => /^[0-9a-f-]{8,}$/i.test(p) || /^\d+$/.test(p)) ?? null;
  const category = categorizePath(path);
  const verb = VERB[method] ?? method;
  const sub = parts.filter((p) => p !== entityType && p !== entityId).join(' ');
  let detail = '';
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const b = body as Record<string, unknown>;
    const interesting = ['status', 'toStatus', 'price', 'regularPrice', 'salePrice', 'quantity', 'stock', 'name', 'title', 'enabled'];
    const bits = interesting
      .filter((k) => b[k] !== undefined && !SENSITIVE_KEY.test(k))
      .slice(0, 3)
      .map((k) => `${k} → ${String(b[k]).slice(0, 60)}`);
    if (bits.length) detail = ` · ${bits.join(', ')}`;
  }
  const action = `${entityType}.${method.toLowerCase()}${sub ? `.${sub.replace(/\s+/g, '-')}` : ''}`;
  const summary = `${verb} ${entityType.replace(/-/g, ' ')}${sub ? ` ${sub.replace(/-/g, ' ')}` : ''}${detail}`;
  return { action, category, entityType, entityId, summary };
}

/**
 * Recording (ported from multi-tenant EcoMate, tenant layer removed):
 * mutations enqueue in memory (never awaited by the business request,
 * never inside its transaction) and flush as one createMany every 2s
 * or 200 rows. Buffer is bounded (10k rows); overflow drops + counts
 * rather than slowing or OOM-ing the API. Retention 180d opportunistic
 * prune on write.
 */
@Injectable()
export class ActivityLogsService implements OnModuleDestroy {
  private readonly logger = new Logger(ActivityLogsService.name);
  private writesSincePrune = 0;
  private buffer: Record<string, unknown>[] = [];
  private dropped = 0;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private flushing = false;

  constructor(private readonly prisma: PrismaService) {
    this.flushTimer = setInterval(() => void this.flush(), 2000);
    this.flushTimer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer);
    await this.flush();
  }

  /** Sync enqueue only — recording never slows the business request. */
  async record(input: ActivityRecordInput): Promise<void> {
    if (this.buffer.length >= 10_000) {
      if (++this.dropped % 1000 === 1) {
        this.logger.warn(`activity log buffer full, dropped=${this.dropped}`);
      }
      return;
    }
    this.buffer.push({
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName || 'Unknown',
      actorEmail: input.actorEmail ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      category: input.category,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      entityLabel: input.entityLabel ?? null,
      summary: input.summary.slice(0, 500),
      method: input.method ?? null,
      path: input.path?.slice(0, 500) ?? null,
      statusCode: input.statusCode ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      metadata: input.metadata ?? undefined,
    });
    if (this.buffer.length >= 200) void this.flush();
  }

  async flush(): Promise<void> {
    if (this.flushing || this.buffer.length === 0) return;
    this.flushing = true;
    const rows = this.buffer;
    this.buffer = [];
    try {
      await this.prisma.adminActivityLog.createMany({ data: rows as any });
      this.writesSincePrune += rows.length;
    } catch (err) {
      // One bad row must not silently drop the whole batch: retry
      // row-by-row and surface failures at error level.
      this.logger.error(
        `activity log flush failed rows=${rows.length}: ${(err as Error).message} — retrying row-by-row`,
      );
      let saved = 0;
      for (const row of rows) {
        try {
          await this.prisma.adminActivityLog.create({ data: row as any });
          saved++;
        } catch (rowErr) {
          this.logger.error(
            `activity log row dropped action=${String(row.action)}: ${(rowErr as Error).message}`,
          );
        }
      }
      this.writesSincePrune += saved;
    } finally {
      this.flushing = false;
    }
    if (this.writesSincePrune >= 5000) {
      this.writesSincePrune = 0;
      await this.prune();
    }
  }

  async prune(): Promise<void> {
    const cutoff = new Date(
      Date.now() - ACTIVITY_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    try {
      await this.prisma.adminActivityLog.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
    } catch (err) {
      this.logger.warn(`activity log prune failed: ${(err as Error).message}`);
    }
  }

  /** Login/session event, deduped per session within 12h. */
  async recordSession(actor: {
    userId: string;
    name: string;
    email?: string | null;
    role?: string | null;
    sessionId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ recorded: boolean }> {
    const since = new Date(Date.now() - 12 * 60 * 60 * 1000);
    const existing = await this.prisma.adminActivityLog.findFirst({
      where: {
        actorUserId: actor.userId,
        action: 'auth.login',
        createdAt: { gte: since },
        metadata: { path: ['sessionId'], equals: actor.sessionId },
      },
      select: { id: true },
    });
    if (existing) return { recorded: false };
    await this.record({
      actorUserId: actor.userId,
      actorName: actor.name,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'auth.login',
      category: 'Auth',
      entityType: 'session',
      summary: 'Signed in to admin',
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { sessionId: actor.sessionId },
    });
    return { recorded: true };
  }

  async list(query: ActivityQuery) {
    const page = Math.max(1, query.page ?? 1);
    const perPage = Math.min(100, Math.max(1, query.perPage ?? 25));
    const where: Record<string, unknown> = {};
    if (query.actorUserId) where.actorUserId = query.actorUserId;
    if (query.category) where.category = query.category;
    if (query.entityType) where.entityType = query.entityType;
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
      where.createdAt = {
        ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}),
        ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}),
      };
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { summary: { contains: q, mode: 'insensitive' } },
        { actorName: { contains: q, mode: 'insensitive' } },
        { actorEmail: { contains: q, mode: 'insensitive' } },
        { entityLabel: { contains: q, mode: 'insensitive' } },
        { entityId: { contains: q, mode: 'insensitive' } },
        { action: { contains: q, mode: 'insensitive' } },
      ];
    }
    const [total, items] = await Promise.all([
      this.prisma.adminActivityLog.count({ where: where as any }),
      this.prisma.adminActivityLog.findMany({
        where: where as any,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
    ]);
    return { items, total, page, perPage, totalPages: Math.ceil(total / perPage) };
  }

  async actors() {
    const rows = await this.prisma.adminActivityLog.groupBy({
      by: ['actorUserId', 'actorName', 'actorEmail'],
      where: { actorUserId: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { actorUserId: 'desc' } },
      take: 200,
    });
    return rows.map((r) => ({
      userId: r.actorUserId,
      name: r.actorName,
      email: r.actorEmail,
      count: r._count._all,
    }));
  }

  async categories() {
    const rows = await this.prisma.adminActivityLog.groupBy({
      by: ['category'],
      _count: { _all: true },
      orderBy: { _count: { category: 'desc' } },
    });
    return rows.map((r) => ({ category: r.category, count: r._count._all }));
  }
}
