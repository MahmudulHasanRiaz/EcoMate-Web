import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { RequiresFeature } from '@ecomate/feature-flags';
import { Roles } from '../common/decorators/roles.decorator';
import {
  Permissions,
  PermissionsAny,
} from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { INBOX_FEATURE } from './inbox.constants';
import { InboxService } from './inbox.service';
import { mintInboxSocketTicket } from './inbox-ticket';
import {
  ListConversationsQueryDto,
  PatchConversationDto,
  SavedReplyDto,
  SendMessageDto,
} from './dto/inbox.dto';

/**
 * Admin Unified Inbox API (shared contract). Class-level licence gate
 * `admin_unified_inbox`; per-channel micros are enforced in the service
 * (a conversation's channel is data, not route metadata). Permissions:
 * view_inbox reads, reply_inbox sends/patches, manage_inbox settings +
 * saved-reply writes — all declared in permission-catalogue.
 */
@Roles('superadmin', 'admin', 'employee')
@Controller('inbox')
@RequiresFeature(INBOX_FEATURE)
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get('conversations')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  listConversations(@Query() query: ListConversationsQueryDto) {
    return this.inbox.listConversations(query);
  }

  @Get('conversations/:id')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  getConversation(@Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.getConversation(id);
  }

  @Get('conversations/:id/messages')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  listMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.inbox.listMessages(id, { before, limit });
  }

  @Post('conversations/:id/messages')
  @PermissionsAny('reply_inbox', 'manage_inbox')
  sendMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user?: any,
  ) {
    return this.inbox.sendMessage(id, dto, user?.userId ?? user?.id);
  }

  @Patch('conversations/:id')
  @PermissionsAny('reply_inbox', 'manage_inbox')
  patchConversation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PatchConversationDto,
    @CurrentUser() user?: any,
  ) {
    return this.inbox.patchConversation(id, dto, user?.userId ?? user?.id);
  }

  @Get('channels')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  listChannels() {
    return this.inbox.listChannels();
  }

  // GET/PUT /inbox/settings: unified route in channels/
  // inbox-channel-settings.controller.ts (core + BYO merged shape).

  @Get('saved-replies')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  listSavedReplies(@Query('channel') channel?: string) {
    return this.inbox.listSavedReplies(channel);
  }

  @Post('saved-replies')
  @Permissions('manage_inbox')
  createSavedReply(@Body() dto: SavedReplyDto, @CurrentUser() user?: any) {
    return this.inbox.createSavedReply(dto, user?.userId ?? user?.id);
  }

  @Patch('saved-replies/:id')
  @Permissions('manage_inbox')
  updateSavedReply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavedReplyDto,
  ) {
    return this.inbox.updateSavedReply(id, dto);
  }

  @Delete('saved-replies/:id')
  @Permissions('manage_inbox')
  deleteSavedReply(@Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.deleteSavedReply(id);
  }

  @Get('stats')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  stats() {
    return this.inbox.stats();
  }

  /** 60s Socket.IO ticket for namespace /inbox (re-mint on reconnect). */
  @Get('realtime/ticket')
  @PermissionsAny('view_inbox', 'reply_inbox', 'manage_inbox')
  realtimeTicket(@CurrentUser() user?: any) {
    return {
      ticket: mintInboxSocketTicket({
        actor: 'admin',
        userId: user?.userId ?? user?.id,
      }),
      namespace: '/inbox',
      path: '/api/socket.io',
    };
  }
}
