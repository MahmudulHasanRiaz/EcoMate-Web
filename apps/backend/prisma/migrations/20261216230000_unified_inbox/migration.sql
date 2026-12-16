-- Phase 6 WS-A (M1 Unified Inbox core): 11 new Inbox* tables only.
-- Additive/expand: no existing table/column touched, previous app version
-- keeps working (rollback = redeploy prior image; rollback.sql drops the
-- new tables). IF NOT EXISTS / DO guards keep it redeploy-safe after a
-- partial apply. pg_trgm already required by CustomerProfile trgm index.

SET lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS "InboxChannelConnection" (
    "id" TEXT PRIMARY KEY,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "externalAccountId" TEXT,
    "displayName" TEXT,
    "credentialRef" TEXT,
    "accessTokenEnc" TEXT,
    "refreshTokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "lastError" TEXT,
    "connectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxChannelConnection_channel_externalAccountId_key" ON "InboxChannelConnection"("channel", "externalAccountId");
CREATE INDEX IF NOT EXISTS "InboxChannelConnection_channel_status_idx" ON "InboxChannelConnection"("channel", "status");
CREATE INDEX IF NOT EXISTS "InboxChannelConnection_status_idx" ON "InboxChannelConnection"("status");

CREATE TABLE IF NOT EXISTS "InboxContact" (
    "id" TEXT PRIMARY KEY,
    "connectionId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "avatarUrl" TEXT,
    "customerId" TEXT,
    "metadata" JSONB,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxContact_connectionId_externalId_key" ON "InboxContact"("connectionId", "externalId");
CREATE INDEX IF NOT EXISTS "InboxContact_channel_phone_idx" ON "InboxContact"("channel", "phone");
CREATE INDEX IF NOT EXISTS "InboxContact_customerId_idx" ON "InboxContact"("customerId");

CREATE TABLE IF NOT EXISTS "InboxConversation" (
    "id" TEXT PRIMARY KEY,
    "connectionId" TEXT NOT NULL,
    "contactId" TEXT,
    "channel" TEXT NOT NULL,
    "externalThreadId" TEXT NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assignedToUserId" TEXT,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3),
    "lastInboundAt" TIMESTAMP(3),
    "lastMessagePreview" TEXT,
    "firstResponseAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "customerReadThroughAt" TIMESTAMP(3),
    "staffReadThroughAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxConversation_connectionId_externalThreadId_key" ON "InboxConversation"("connectionId", "externalThreadId");
CREATE INDEX IF NOT EXISTS "InboxConversation_channel_externalThreadId_idx" ON "InboxConversation"("channel", "externalThreadId");
CREATE INDEX IF NOT EXISTS "InboxConversation_status_lastMessageAt_idx" ON "InboxConversation"("status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_channel_status_idx" ON "InboxConversation"("channel", "status");
CREATE INDEX IF NOT EXISTS "InboxConversation_assignedToUserId_status_idx" ON "InboxConversation"("assignedToUserId", "status");
CREATE INDEX IF NOT EXISTS "InboxConversation_customerId_idx" ON "InboxConversation"("customerId");
CREATE INDEX IF NOT EXISTS "InboxConversation_customerPhone_idx" ON "InboxConversation"("customerPhone");
CREATE INDEX IF NOT EXISTS "InboxConversation_connectionId_status_lastMessageAt_idx" ON "InboxConversation"("connectionId", "status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_status_unreadCount_lastMessageAt_idx" ON "InboxConversation"("status", "unreadCount", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_lastMessageAt_idx" ON "InboxConversation"("lastMessageAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_updatedAt_idx" ON "InboxConversation"("updatedAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_status_updatedAt_idx" ON "InboxConversation"("status", "updatedAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_createdAt_idx" ON "InboxConversation"("createdAt");
CREATE INDEX IF NOT EXISTS "InboxConversation_customerName_trgm_idx" ON "InboxConversation" USING GIN ("customerName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "InboxConversation_customerPhone_trgm_idx" ON "InboxConversation" USING GIN ("customerPhone" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "InboxConversation_lastMessagePreview_trgm_idx" ON "InboxConversation" USING GIN ("lastMessagePreview" gin_trgm_ops);

CREATE TABLE IF NOT EXISTS "InboxMessage" (
    "id" TEXT PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "senderUserId" TEXT,
    "replyToMessageId" TEXT,
    "quotedBody" TEXT,
    "quotedDirection" TEXT,
    "quotedSenderLabel" TEXT,
    "externalMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RECORDED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "metadata" JSONB,
    "mediaStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
    "mediaExpiredAt" TIMESTAMP(3),
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxMessage_conversationId_externalMessageId_key" ON "InboxMessage"("conversationId", "externalMessageId");
CREATE INDEX IF NOT EXISTS "InboxMessage_conversationId_createdAt_idx" ON "InboxMessage"("conversationId", "createdAt");
CREATE INDEX IF NOT EXISTS "InboxMessage_status_createdAt_idx" ON "InboxMessage"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "InboxMessage_mediaStatus_createdAt_idx" ON "InboxMessage"("mediaStatus", "createdAt");
CREATE INDEX IF NOT EXISTS "InboxMessage_conversationId_replyToMessageId_idx" ON "InboxMessage"("conversationId", "replyToMessageId");

CREATE TABLE IF NOT EXISTS "InboxMessageReaction" (
    "id" TEXT PRIMARY KEY,
    "messageId" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "actorUserId" TEXT,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxMessageReaction_messageId_actorKey_key" ON "InboxMessageReaction"("messageId", "actorKey");
CREATE INDEX IF NOT EXISTS "InboxMessageReaction_messageId_idx" ON "InboxMessageReaction"("messageId");

CREATE TABLE IF NOT EXISTS "InboxTag" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6B7280',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxTag_name_key" ON "InboxTag"("name");

CREATE TABLE IF NOT EXISTS "InboxConversationTag" (
    "conversationId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InboxConversationTag_pkey" PRIMARY KEY ("conversationId", "tagId")
);

CREATE INDEX IF NOT EXISTS "InboxConversationTag_conversationId_idx" ON "InboxConversationTag"("conversationId");
CREATE INDEX IF NOT EXISTS "InboxConversationTag_tagId_idx" ON "InboxConversationTag"("tagId");

CREATE TABLE IF NOT EXISTS "InboxSavedReply" (
    "id" TEXT PRIMARY KEY,
    "title" TEXT NOT NULL,
    "shortcut" TEXT,
    "body" TEXT NOT NULL,
    "channel" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "InboxSavedReply_isActive_idx" ON "InboxSavedReply"("isActive");
CREATE INDEX IF NOT EXISTS "InboxSavedReply_channel_idx" ON "InboxSavedReply"("channel");
CREATE UNIQUE INDEX IF NOT EXISTS "InboxSavedReply_shortcut_key" ON "InboxSavedReply"("shortcut");

CREATE TABLE IF NOT EXISTS "InboxAutoReplyRule" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "triggerKeywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "replyBody" TEXT NOT NULL,
    "channel" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "InboxAutoReplyRule_isEnabled_idx" ON "InboxAutoReplyRule"("isEnabled");
CREATE INDEX IF NOT EXISTS "InboxAutoReplyRule_channel_idx" ON "InboxAutoReplyRule"("channel");

CREATE TABLE IF NOT EXISTS "InboxWebhookEvent" (
    "id" TEXT PRIMARY KEY,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxWebhookEvent_provider_eventId_key" ON "InboxWebhookEvent"("provider", "eventId");
CREATE INDEX IF NOT EXISTS "InboxWebhookEvent_provider_createdAt_idx" ON "InboxWebhookEvent"("provider", "createdAt");

CREATE TABLE IF NOT EXISTS "InboxAuditLog" (
    "id" TEXT PRIMARY KEY,
    "action" TEXT NOT NULL,
    "channel" TEXT,
    "entityId" TEXT,
    "actorUserId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "InboxAuditLog_action_createdAt_idx" ON "InboxAuditLog"("action", "createdAt");
CREATE INDEX IF NOT EXISTS "InboxAuditLog_entityId_idx" ON "InboxAuditLog"("entityId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxContact_connectionId_fkey') THEN
        ALTER TABLE "InboxContact" ADD CONSTRAINT "InboxContact_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "InboxChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxContact_customerId_fkey') THEN
        ALTER TABLE "InboxContact" ADD CONSTRAINT "InboxContact_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_connectionId_fkey') THEN
        ALTER TABLE "InboxConversation" ADD CONSTRAINT "InboxConversation_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "InboxChannelConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_contactId_fkey') THEN
        ALTER TABLE "InboxConversation" ADD CONSTRAINT "InboxConversation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "InboxContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_customerId_fkey') THEN
        ALTER TABLE "InboxConversation" ADD CONSTRAINT "InboxConversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversation_assignedToUserId_fkey') THEN
        ALTER TABLE "InboxConversation" ADD CONSTRAINT "InboxConversation_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxMessage_conversationId_fkey') THEN
        ALTER TABLE "InboxMessage" ADD CONSTRAINT "InboxMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "InboxConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxMessage_replyToMessageId_fkey') THEN
        ALTER TABLE "InboxMessage" ADD CONSTRAINT "InboxMessage_replyToMessageId_fkey" FOREIGN KEY ("replyToMessageId") REFERENCES "InboxMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxMessageReaction_messageId_fkey') THEN
        ALTER TABLE "InboxMessageReaction" ADD CONSTRAINT "InboxMessageReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "InboxMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversationTag_conversationId_fkey') THEN
        ALTER TABLE "InboxConversationTag" ADD CONSTRAINT "InboxConversationTag_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "InboxConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxConversationTag_tagId_fkey') THEN
        ALTER TABLE "InboxConversationTag" ADD CONSTRAINT "InboxConversationTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "InboxTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InboxSavedReply_createdByUserId_fkey') THEN
        ALTER TABLE "InboxSavedReply" ADD CONSTRAINT "InboxSavedReply_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
