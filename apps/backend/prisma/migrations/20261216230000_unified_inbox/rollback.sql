-- Rollback for 20261216230000_unified_inbox. DESTRUCTIVE for inbox data
-- only (conversations/messages/tags/replies); no pre-existing table is
-- touched. Prefer redeploying the prior image and leaving tables in
-- place; run this only when the feature is being removed for good.

SET lock_timeout = '3s';

DROP TABLE IF EXISTS "InboxAuditLog" CASCADE;
DROP TABLE IF EXISTS "InboxWebhookEvent" CASCADE;
DROP TABLE IF EXISTS "InboxAutoReplyRule" CASCADE;
DROP TABLE IF EXISTS "InboxSavedReply" CASCADE;
DROP TABLE IF EXISTS "InboxConversationTag" CASCADE;
DROP TABLE IF EXISTS "InboxTag" CASCADE;
DROP TABLE IF EXISTS "InboxMessageReaction" CASCADE;
DROP TABLE IF EXISTS "InboxMessage" CASCADE;
DROP TABLE IF EXISTS "InboxConversation" CASCADE;
DROP TABLE IF EXISTS "InboxContact" CASCADE;
DROP TABLE IF EXISTS "InboxChannelConnection" CASCADE;
