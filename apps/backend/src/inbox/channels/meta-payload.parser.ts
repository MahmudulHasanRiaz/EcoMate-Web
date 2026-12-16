/**
 * Pure parsers: Meta webhook payloads → WS-A ingest events.
 * Shapes follow MT inbox-webhooks.controller.ts (live-proven) and
 * Meta docs: Messenger/Instagram `entry[].messaging[]`, WhatsApp
 * `entry[].changes[].value.{messages,statuses,contacts,metadata}`.
 */
import type { InboundMessageEvent, InboxChannel } from './channel-contract';

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? v.map((x) => rec(x)) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

export type ParsedWebhookEvent =
  | { kind: 'message'; event: InboundMessageEvent }
  | {
      kind: 'status';
      channel: InboxChannel;
      externalMessageId: string;
      status: 'SENT' | 'DELIVERED' | 'READ' | 'PLAYED' | 'FAILED';
      error?: string;
    }
  | {
      kind: 'reaction';
      channel: InboxChannel;
      externalAccountId: string;
      externalThreadId: string;
      targetExternalMessageId: string;
      emoji: string;
      actorKey: string;
    }
  | {
      kind: 'read';
      channel: InboxChannel;
      externalAccountId: string;
      externalThreadId: string;
      watermark: Date | null;
      seenExternalMessageId: string | null;
    };

function metaAttachment(a: Rec): Record<string, unknown> & { kind: string } {
  const type = str(a['type']) || 'file';
  const payload = rec(a['payload']);
  const coords = rec(payload['coordinates']);
  return {
    kind: type,
    url: str(payload['url']),
    ...(payload['sticker_id'] ? { stickerId: String(payload['sticker_id']) } : {}),
    ...(type === 'location'
      ? {
          latitude: num(coords['lat'] ?? payload['lat']),
          longitude: num(coords['long'] ?? payload['long']),
          name: str(a['title']) || null,
        }
      : {}),
    ...(type === 'story_mention' ? { storyMention: true } : {}),
    ...(a['title'] ? { title: str(a['title']) } : {}),
  };
}

/** Messenger (`object:'page'`) + Instagram (`object:'instagram'`). */
export function parseMetaMessagingPayload(body: unknown): {
  channel: 'MESSENGER' | 'INSTAGRAM';
  accountIds: string[];
  events: ParsedWebhookEvent[];
} {
  const payload = rec(body);
  const channel = str(payload['object']) === 'instagram' ? 'INSTAGRAM' : 'MESSENGER';
  const events: ParsedWebhookEvent[] = [];
  const accountIds: string[] = [];

  for (const entry of arr(payload['entry'])) {
    const accountId = str(entry['id']);
    if (accountId) accountIds.push(accountId);
    const messaging = [...arr(entry['messaging']), ...arr(entry['standby'])];
    for (const event of messaging) {
      const senderId = str(rec(event['sender'])['id']);
      const recipientId = str(rec(event['recipient'])['id']);
      const ts = num(event['timestamp']);
      const providerTimestamp = ts ? new Date(ts) : null;
      const message = rec(event['message']);

      if (message['mid']) {
        const isEcho = Boolean(message['is_echo']);
        const attachments = arr(message['attachments']).map(metaAttachment);
        const quickReply = rec(message['quick_reply']);
        const replyTo = rec(message['reply_to']);
        events.push({
          kind: 'message',
          event: {
            channel,
            externalAccountId: accountId,
            externalThreadId: isEcho ? recipientId : senderId,
            externalMessageId: str(message['mid']),
            providerEventId: `${channel}:${str(message['mid'])}`,
            body:
              str(message['text']) ||
              (attachments[0] ? `[${attachments[0].kind}]` : '[message]'),
            direction: isEcho ? 'OUTBOUND' : 'INBOUND',
            providerTimestamp,
            replyToExternalMessageId: str(replyTo['mid']) || null,
            metadata: {
              ...(attachments[0] ? { attachment: attachments[0] } : {}),
              ...(attachments.length > 1 ? { attachments } : {}),
              ...(quickReply['payload']
                ? { quickReplyPayload: str(quickReply['payload']) }
                : {}),
              ...(isEcho ? { echo: true } : {}),
            },
          },
        });
      }

      const postback = rec(event['postback']);
      if (postback['payload'] || postback['title']) {
        const mid =
          str(postback['mid']) ||
          `postback:${senderId}:${ts}:${str(postback['payload'])}`;
        events.push({
          kind: 'message',
          event: {
            channel,
            externalAccountId: accountId,
            externalThreadId: senderId,
            externalMessageId: mid,
            providerEventId: `${channel}:${mid}`,
            body: str(postback['title']) || str(postback['payload']),
            direction: 'INBOUND',
            providerTimestamp,
            metadata: {
              postback: {
                title: str(postback['title']),
                payload: str(postback['payload']),
              },
            },
          },
        });
      }

      const reaction = rec(event['reaction']);
      if (reaction['mid']) {
        const raw = str(reaction['emoji'] ?? reaction['reaction']);
        events.push({
          kind: 'reaction',
          channel,
          externalAccountId: accountId,
          externalThreadId: senderId,
          targetExternalMessageId: str(reaction['mid']),
          emoji:
            str(reaction['action']) === 'unreact' ? '' : raw === 'love' ? '❤️' : raw,
          actorKey: senderId,
        });
      }

      const read = rec(event['read']);
      const seen = rec(event['seen']);
      const readMid = str(read['mid'] ?? seen['mid']);
      const watermark = num(read['watermark'] ?? seen['watermark']);
      if (readMid || watermark) {
        events.push({
          kind: 'read',
          channel,
          externalAccountId: accountId,
          externalThreadId: senderId,
          watermark: watermark ? new Date(watermark) : null,
          seenExternalMessageId: readMid || null,
        });
      }

      const delivery = rec(event['delivery']);
      const mids = Array.isArray(delivery['mids']) ? delivery['mids'] : [];
      for (const mid of mids) {
        events.push({
          kind: 'status',
          channel,
          externalMessageId: String(mid),
          status: 'DELIVERED',
        });
      }
    }
  }
  return { channel, accountIds, events };
}

/** WhatsApp Cloud API `messages` webhook field. */
export function parseWhatsAppPayload(body: unknown): {
  phoneNumberIds: string[];
  events: ParsedWebhookEvent[];
} {
  const payload = rec(body);
  const events: ParsedWebhookEvent[] = [];
  const phoneNumberIds: string[] = [];

  for (const entry of arr(payload['entry'])) {
    for (const change of arr(entry['changes'])) {
      const value = rec(change['value']);
      const phoneNumberId = str(rec(value['metadata'])['phone_number_id']);
      if (phoneNumberId) phoneNumberIds.push(phoneNumberId);
      const contacts = arr(value['contacts']);
      const profileName = str(rec(contacts[0]?.['profile'])['name']);

      for (const msg of arr(value['messages'])) {
        const from = str(msg['from']);
        const type = str(msg['type']) || 'text';
        const ts = num(msg['timestamp']);
        if (type === 'reaction') {
          const reaction = rec(msg['reaction']);
          events.push({
            kind: 'reaction',
            channel: 'WHATSAPP',
            externalAccountId: phoneNumberId,
            externalThreadId: from,
            targetExternalMessageId: str(reaction['message_id']),
            emoji: str(reaction['emoji']),
            actorKey: from,
          });
          continue;
        }
        const metadata: Record<string, unknown> = {};
        let text = '';
        if (type === 'text') {
          text = str(rec(msg['text'])['body']);
        } else if (
          ['image', 'video', 'audio', 'voice', 'document', 'sticker'].includes(type)
        ) {
          const media = rec(msg[type]);
          text = str(media['caption']) || `[${type}]`;
          metadata.attachment = {
            kind: type,
            url: '',
            // Provider media id, not a URL: bytes need an authenticated
            // Graph fetch; never fabricate a link.
            providerMediaId: str(media['id']),
            mimeType: str(media['mime_type']) || null,
            caption: str(media['caption']) || null,
            name: str(media['filename']) || null,
          };
        } else if (type === 'location') {
          const loc = rec(msg['location']);
          text = str(loc['name']) || str(loc['address']) || '[location]';
          metadata.attachment = {
            kind: 'location',
            url: '',
            latitude: num(loc['latitude']),
            longitude: num(loc['longitude']),
            name: str(loc['name']) || null,
            address: str(loc['address']) || null,
          };
        } else if (type === 'interactive') {
          const interactive = rec(msg['interactive']);
          const reply = rec(interactive['button_reply'] ?? interactive['list_reply']);
          text = str(reply['title']) || '[interactive]';
          metadata.interactive = {
            type: str(interactive['type']),
            replyId: str(reply['id']),
            title: str(reply['title']),
          };
        } else if (type === 'button') {
          const button = rec(msg['button']);
          text = str(button['text']) || '[button]';
          metadata.button = { text: str(button['text']), payload: str(button['payload']) };
        } else {
          text = `[${type}]`;
          metadata.providerType = type;
        }
        events.push({
          kind: 'message',
          event: {
            channel: 'WHATSAPP',
            externalAccountId: phoneNumberId,
            externalThreadId: from,
            externalMessageId: str(msg['id']),
            providerEventId: `WHATSAPP:${str(msg['id'])}`,
            body: text || `[${type}]`,
            direction: 'INBOUND',
            providerTimestamp: ts ? new Date(ts * 1000) : null,
            customerName: profileName || null,
            customerPhone: from ? `+${from}` : null,
            replyToExternalMessageId: str(rec(msg['context'])['id']) || null,
            metadata,
          },
        });
      }

      for (const status of arr(value['statuses'])) {
        const mapped = (
          {
            sent: 'SENT',
            delivered: 'DELIVERED',
            read: 'READ',
            played: 'PLAYED',
            failed: 'FAILED',
          } as const
        )[str(status['status']) as 'sent'];
        if (!mapped) continue;
        const errors = arr(status['errors']);
        events.push({
          kind: 'status',
          channel: 'WHATSAPP',
          externalMessageId: str(status['id']),
          status: mapped,
          ...(errors[0]
            ? {
                error: `${str(errors[0]['code'] ?? '')} ${str(errors[0]['title'] ?? errors[0]['message'])}`.trim(),
              }
            : {}),
        });
      }
    }
  }
  return { phoneNumberIds, events };
}
