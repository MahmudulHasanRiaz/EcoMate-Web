import { Injectable, Logger } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import type { Server } from 'socket.io';
import { createSocketRedis } from './inbox-redis-io.adapter';
import {
  INBOX_ADMIN_ROOM,
  INBOX_EVENTS,
  inboxConversationRoom,
} from './inbox.constants';

/**
 * Realtime fan-out seam. The gateway attaches its Socket.IO server here;
 * core services emit through this service only, so HTTP paths never depend
 * on the gateway class (and unit tests can stub one method).
 *
 * Rooms: `inbox:admin` (every staff socket) and
 * `inbox:conversation:<id>` (staff viewing it + that website visitor).
 * Events (shared contract): `message.created`, `conversation.updated`.
 * Payloads are the same view objects the REST API returns.
 *
 * Single-instance emit for now; multi-instance needs the Redis adapter
 * (WS-E infra decision — see REPORT). Emit is best-effort: a realtime
 * failure must never fail the message write that triggered it.
 */
@Injectable()
export class InboxEventsService {
  private readonly logger = new Logger(InboxEventsService.name);
  private server: Server | null = null;

  attachServer(server: Server): void {
    this.server = server;
  }

  emitMessageCreated(message: unknown, conversation: unknown): void {
    // Internal notes must never reach the visitor's conversation room.
    const direction = (message as { direction?: string } | null)?.direction;
    this.emit(
      INBOX_EVENTS.messageCreated,
      { message, conversation },
      direction === 'INTERNAL_NOTE'
        ? undefined
        : conversationIdOf(conversation, message),
    );
  }

  emitConversationUpdated(conversation: unknown): void {
    this.emit(
      INBOX_EVENTS.conversationUpdated,
      { conversation },
      conversationIdOf(conversation),
    );
  }

  private emitter: Emitter | null | undefined;

  private emit(event: string, payload: unknown, conversationId?: string) {
    try {
      if (this.server) {
        // Redis adapter (main.ts) fans this out across API replicas.
        this.server.to(INBOX_ADMIN_ROOM).emit(event, payload);
        if (conversationId) {
          this.server
            .to(inboxConversationRoom(conversationId))
            .emit(event, payload);
        }
        return;
      }
      // No gateway in this process (worker): publish via Redis emitter
      // into the same rooms. No Redis configured = realtime off here,
      // polling still covers clients. Best-effort, never throws.
      if (this.emitter === undefined) {
        const redis = createSocketRedis();
        if (redis) {
          redis.on('error', () => undefined);
          redis.connect().catch(() => undefined);
          this.emitter = new Emitter(redis as never);
        } else {
          this.emitter = null;
        }
      }
      if (!this.emitter) return;
      this.emitter.to(INBOX_ADMIN_ROOM).emit(event, payload as never);
      if (conversationId) {
        this.emitter
          .to(inboxConversationRoom(conversationId))
          .emit(event, payload as never);
      }
    } catch (err) {
      this.logger.warn(`inbox realtime emit failed: ${String(err)}`);
    }
  }
}

function conversationIdOf(...candidates: unknown[]): string | undefined {
  for (const c of candidates) {
    if (c && typeof c === 'object') {
      const record = c as Record<string, unknown>;
      if (typeof record.conversationId === 'string') {
        return record.conversationId;
      }
      if (typeof record.id === 'string') return record.id;
    }
  }
  return undefined;
}
