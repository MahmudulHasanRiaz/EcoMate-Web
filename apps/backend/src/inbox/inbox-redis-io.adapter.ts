import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { ServerOptions } from 'socket.io';
import Redis from 'ioredis';

/**
 * Socket.IO Redis adapter (Phase 6 WS-E; ported from MT
 * inbox/inbox-redis-io.adapter.ts): rooms, presence (fetchSockets) and
 * broadcasts work across API replicas, and the worker process publishes
 * into the same rooms via @socket.io/redis-emitter.
 *
 * ST adaptation: MT imports createInboxRedis() from inbox-events.service;
 * WS-A owns that service in ST. This file is self-contained (env parsing
 * mirrors queue/queue.module.ts: REDIS_URL wins only when REDIS_HOST is
 * unset) so WS-E does not depend on WS-A's final export name. INTEGRATOR:
 * if WS-A lands createInboxRedis with identical semantics, delete
 * createSocketRedis below and import theirs — one Redis-env parser only.
 *
 * Falls back to the in-memory adapter when Redis is not configured
 * (dev / single replica) instead of failing boot. In compose, REDIS_URL
 * is always set, so demo/production always get the Redis adapter.
 */
export function createSocketRedis(): Redis | null {
  const redisUrl = process.env['REDIS_URL'];
  const host = process.env['REDIS_HOST'];
  if (redisUrl && !host) {
    return new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  }
  if (!host && !redisUrl) return null;
  return new Redis({
    host: host || 'localhost',
    port: Number(process.env['REDIS_PORT']) || 6379,
    password: process.env['REDIS_PASSWORD'] || undefined,
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export class InboxRedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;

  async connectToRedis(): Promise<void> {
    const pub = createSocketRedis();
    if (!pub) return;
    const sub = pub.duplicate();
    pub.on('error', () => undefined);
    sub.on('error', () => undefined);
    await Promise.all([pub.connect(), sub.connect()]);
    this.adapterConstructor = createAdapter(pub, sub);
  }

  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) server.adapter(this.adapterConstructor);
    return server;
  }
}
