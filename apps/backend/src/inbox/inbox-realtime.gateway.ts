import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import {
  INBOX_ADMIN_ROOM,
  INBOX_NAMESPACE,
  INBOX_SOCKET_PATH,
  inboxConversationRoom,
} from './inbox.constants';
import { InboxEventsService } from './inbox-events.service';
import {
  verifyInboxSocketTicket,
  verifyInboxVisitorToken,
  type InboxSocketTicket,
} from './inbox-ticket';

type SocketData = { ticket: InboxSocketTicket };

/**
 * Unified Inbox realtime gateway (MT parity, tenant-free).
 *
 * Auth: 60s signed ticket minted by an already-guarded HTTP endpoint
 * (GET /inbox/realtime/ticket for staff, website session/messages for
 * visitors). Rooms derive only from the ticket: staff join `inbox:admin`
 * and may join a conversation room; a visitor is pinned to its own
 * conversation room and can join nothing else. Sockets are force-
 * disconnected after 15 minutes so permission/feature changes cannot
 * ride a forever connection; clients re-mint on reconnect.
 *
 * Server→client events: `message.created`, `conversation.updated`
 * (emitted via InboxEventsService). Client→server: `conversation.join`
 * / `conversation.leave` (staff only).
 */
@WebSocketGateway({
  namespace: INBOX_NAMESPACE,
  path: INBOX_SOCKET_PATH,
  transports: ['websocket', 'polling'],
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 64 * 1024,
  pingInterval: 25_000,
  pingTimeout: 20_000,
})
export class InboxRealtimeGateway
  implements OnGatewayInit, OnGatewayConnection
{
  private readonly logger = new Logger(InboxRealtimeGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(private readonly events: InboxEventsService) {}

  afterInit(server: Server): void {
    this.events.attachServer(server);
    server.use((socket, next) => {
      const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
      let ticket = verifyInboxSocketTicket(
        typeof auth.ticket === 'string' ? auth.ticket : '',
      );
      if (!ticket && typeof auth.visitorToken === 'string') {
        // WS-D widget connects with its long-lived visitor token; it
        // only ever joins that token's own conversation room.
        const visitor = verifyInboxVisitorToken(auth.visitorToken);
        if (visitor) {
          ticket = {
            actor: 'visitor',
            conversationId: visitor.conversationId,
            exp: visitor.exp,
          };
        }
      }
      if (!ticket) return next(new Error('invalid_ticket'));
      (socket.data as SocketData).ticket = ticket;
      return next();
    });
  }

  async handleConnection(socket: Socket): Promise<void> {
    const { ticket } = socket.data as SocketData;
    if (!ticket) {
      socket.disconnect(true);
      return;
    }
    if (ticket.actor === 'admin') {
      await socket.join(INBOX_ADMIN_ROOM);
    } else if (ticket.conversationId) {
      await socket.join(inboxConversationRoom(ticket.conversationId));
    }
    const timer = setTimeout(
      () => socket.disconnect(true),
      15 * 60 * 1000,
    );
    timer.unref?.();
    socket.on('disconnect', () => clearTimeout(timer));
  }

  @SubscribeMessage('conversation.join')
  async joinConversation(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { conversationId?: string },
  ): Promise<{ joined: boolean }> {
    const { ticket } = socket.data as SocketData;
    if (ticket.actor !== 'admin' || !body?.conversationId) {
      return { joined: false };
    }
    await socket.join(inboxConversationRoom(body.conversationId));
    return { joined: true };
  }

  @SubscribeMessage('conversation.leave')
  async leaveConversation(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { conversationId?: string },
  ): Promise<{ left: boolean }> {
    if (!body?.conversationId) return { left: false };
    await socket.leave(inboxConversationRoom(body.conversationId));
    return { left: true };
  }
}
