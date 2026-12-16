import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  INBOX_CHANNELS,
  INBOX_CONVERSATION_STATUSES,
} from '../inbox.constants';

export class ListConversationsQueryDto {
  @IsOptional() @IsIn(INBOX_CHANNELS as unknown as string[]) channel?: string;
  @IsOptional()
  @IsIn(INBOX_CONVERSATION_STATUSES as unknown as string[])
  status?: string;
  @IsOptional() @IsString() connectionId?: string;
  @IsOptional() @IsString() assignedToUserId?: string;
  @IsOptional() @IsString() tagId?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  /** 'true' = only conversations with unread inbound. */
  @IsOptional() @IsString() unreadOnly?: string;
  /** WS-C alias of unreadOnly ('true'). */
  @IsOptional() unread?: string | boolean;
  /** WS-C alias of assignedToUserId. */
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsString() page?: string;
  @IsOptional() @IsString() limit?: string;
}

export class SendMessageDto {
  @IsString() @MaxLength(10000) body!: string;
  /** WS-C contract: 'reply' | 'note' | 'reaction'. Reaction carries an
   *  empty body + reaction emoji + replyToMessageId (target message). */
  @IsOptional() @IsIn(['reply', 'note', 'reaction']) kind?: string;
  @IsOptional() @IsString() @MaxLength(16) reaction?: string;
  /** Internal staff note — never sent to the channel, never shown to
   *  website visitors. */
  @IsOptional() @IsBoolean() internalNote?: boolean;
  @IsOptional() @IsUUID() replyToMessageId?: string;
  @IsOptional() @IsObject() metadata?: Record<string, unknown>;
}

export class PatchConversationDto {
  @IsOptional()
  @IsIn(INBOX_CONVERSATION_STATUSES as unknown as string[])
  status?: string;
  /** null = unassign. */
  @IsOptional() assignedToUserId?: string | null;
  /** WS-C assign-to-me: server resolves the caller (profile id), so the
   *  admin never has to guess which id space its auth user carries. */
  @IsOptional() @IsBoolean() assignToMe?: boolean;
  /** WS-C tag names (full replacement); server upserts InboxTag rows. */
  @IsOptional() @IsArray() @IsString({ each: true }) tagNames?: string[];
  /** true = mark read (unreadCount 0, staffReadThroughAt now). */
  @IsOptional() @IsBoolean() read?: boolean;
  /** Full replacement tag id set. */
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) tagIds?: string[];
}

export class SavedReplyDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(50) shortcut?: string;
  @IsString() @MinLength(1) @MaxLength(10000) body!: string;
  @IsOptional() @IsIn(INBOX_CHANNELS as unknown as string[]) channel?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateInboxSettingsDto {
  @IsOptional() @IsBoolean() websiteChatEnabled?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) greetingMessage?: string;
  @IsOptional() @IsString() @MaxLength(1000) awayMessage?: string;
  @IsOptional() @IsBoolean() autoReplyEnabled?: boolean;
  @IsOptional() @IsObject() channelEnabled?: Record<string, boolean>;
}

export class WebsiteSessionDto {
  /** Client-persisted visitor id to resume the same thread; omit = new. */
  @IsOptional() @IsString() @MaxLength(100) visitorId?: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
}

export class WebsiteMessageDto {
  @IsString() @MinLength(1) @MaxLength(10000) body!: string;
  @IsOptional() @IsUUID() replyToMessageId?: string;
  /** Widget optimistic-row id; echoed back for dedupe (WS-D). */
  @IsOptional() @IsString() @MaxLength(100) clientMessageId?: string;
}
