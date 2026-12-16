import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  INBOX_CHANNELS,
  INBOX_SETTINGS_KEY,
  isInboxChannel,
  type InboxChannel,
} from './inbox.constants';
import {
  DEFAULT_INBOX_SETTINGS,
  type InboxSettings,
} from './inbox.types';

/**
 * Non-secret inbox settings in SystemSetting (`inbox.settings`), same
 * pattern as other ST settings blobs. Defaults are config-gated OFF:
 * website chat hidden until Boss enables it, auto-reply off until rules
 * exist and are enabled. BYO provider credentials are WS-B's separate
 * `inbox.byo.*` keys — never read or returned here.
 */
@Injectable()
export class InboxSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<InboxSettings> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: INBOX_SETTINGS_KEY },
    });
    if (!row) return { ...DEFAULT_INBOX_SETTINGS };
    try {
      return sanitize(JSON.parse(row.value));
    } catch {
      return { ...DEFAULT_INBOX_SETTINGS };
    }
  }

  async update(patch: Partial<InboxSettings>): Promise<InboxSettings> {
    const next = sanitize({ ...(await this.get()), ...patch });
    await this.prisma.systemSetting.upsert({
      where: { key: INBOX_SETTINGS_KEY },
      create: { key: INBOX_SETTINGS_KEY, value: JSON.stringify(next) },
      update: { value: JSON.stringify(next) },
    });
    return next;
  }

  async isChannelEnabled(channel: InboxChannel): Promise<boolean> {
    const settings = await this.get();
    if (channel === 'WEBSITE' && !settings.websiteChatEnabled) return false;
    return settings.channelEnabled[channel] !== false;
  }
}

function sanitize(raw: unknown): InboxSettings {
  const input =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const channelEnabled: InboxSettings['channelEnabled'] = {};
  const rawChannels =
    input.channelEnabled && typeof input.channelEnabled === 'object'
      ? (input.channelEnabled as Record<string, unknown>)
      : {};
  for (const channel of INBOX_CHANNELS) {
    if (typeof rawChannels[channel] === 'boolean') {
      channelEnabled[channel] = rawChannels[channel] as boolean;
    }
  }
  return {
    websiteChatEnabled: input.websiteChatEnabled === true,
    greetingMessage:
      typeof input.greetingMessage === 'string'
        ? input.greetingMessage.slice(0, 1000)
        : '',
    awayMessage:
      typeof input.awayMessage === 'string'
        ? input.awayMessage.slice(0, 1000)
        : '',
    autoReplyEnabled: input.autoReplyEnabled === true,
    channelEnabled,
  };
}

export { isInboxChannel };
