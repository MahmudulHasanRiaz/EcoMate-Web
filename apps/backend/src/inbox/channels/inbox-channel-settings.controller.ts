/**
 * Unified GET/PUT /api/inbox/settings (Phase 6 integration).
 *
 * One route, merged shape WS-C settings.tsx consumes:
 *  - WS-A core non-secret settings (websiteChatEnabled, greeting/away,
 *    autoReplyEnabled, channelEnabled) from `inbox.settings`;
 *  - WS-B BYO config view (meta/messenger/instagram/whatsapp/tiktok,
 *    secrets masked to has* booleans, verify token + webhook URLs);
 *  - WS-C aliases: meta.pageId / meta.hasPageAccessToken /
 *    meta.instagramAccountId, channels{lowercase:enabled},
 *    webhookUrl + verifyToken at top level.
 * PUT accepts the WS-C shape, the WS-B native shape, and core fields;
 * secrets are write-only (blank keeps, null clears — WS-B merge-save).
 * Licence: admin_unified_inbox (class) — per-channel micros are
 * enforced where channels are used, not by hiding settings, so a
 * client can pre-configure before the micro is added. Permission:
 * manage_inbox for both read (verify token is in the view) and write.
 */
import { Body, Controller, Get, Put } from '@nestjs/common';
import { RequiresFeature } from '@ecomate/feature-flags';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { INBOX_CHANNELS, INBOX_FEATURE } from '../inbox.constants';
import { InboxSettingsService } from '../inbox-settings.service';
import { InboxChannelSettingsService } from './inbox-channel-settings.service';

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec =>
  v && typeof v === 'object' ? (v as Rec) : {};

@Controller('inbox/settings')
@Roles('superadmin', 'admin', 'employee')
@RequiresFeature(INBOX_FEATURE)
export class InboxChannelSettingsController {
  constructor(
    private readonly channelSettings: InboxChannelSettingsService,
    private readonly coreSettings: InboxSettingsService,
  ) {}

  @Get()
  @Permissions('manage_inbox')
  async get() {
    const [byo, core] = await Promise.all([
      this.channelSettings.settingsView(),
      this.coreSettings.get(),
    ]);
    const firstPage = byo.messenger.pages[0];
    const channels: Record<string, boolean> = {};
    for (const channel of INBOX_CHANNELS) {
      const key = channel.toLowerCase();
      const byoEnabled =
        channel === 'WEBSITE'
          ? core.websiteChatEnabled
          : Boolean((byo as unknown as Rec)[key] && rec((byo as unknown as Rec)[key])['enabled']);
      channels[key] =
        core.channelEnabled[channel] !== false && byoEnabled;
    }
    return {
      ...byo,
      ...core,
      meta: {
        ...byo.meta,
        pageId: firstPage?.pageId ?? '',
        hasPageAccessToken: Boolean(firstPage?.hasPageAccessToken),
        instagramAccountId: byo.instagram.igAccountId ?? '',
      },
      channels,
      webhookUrl: byo.webhookUrls.meta ?? '',
      verifyToken: byo.meta.verifyToken ?? '',
    };
  }

  @Put()
  @Permissions('manage_inbox')
  async put(@Body() body: Rec) {
    const input = body ?? {};
    const meta = { ...rec(input['meta']) };
    const channelsInput = rec(input['channels']);
    const byo: Rec = {
      meta: {
        appId: meta['appId'],
        appSecret: meta['appSecret'],
        verifyToken: meta['verifyToken'],
        graphVersion: meta['graphVersion'],
      },
      messenger: { ...rec(input['messenger']) },
      instagram: { ...rec(input['instagram']) },
      whatsapp: { ...rec(input['whatsapp']) },
      website: { ...rec(input['website']) },
      tiktok: { ...rec(input['tiktok']) },
    };
    // WS-C flat Meta fields -> WS-B native shape.
    const pageId = typeof meta['pageId'] === 'string' ? meta['pageId'].trim() : '';
    if (pageId && !Array.isArray(rec(byo['messenger'])['pages'])) {
      rec(byo['messenger'])['pages'] = [
        { pageId, pageAccessToken: meta['pageAccessToken'] },
      ];
    }
    if (meta['instagramAccountId'] !== undefined && rec(byo['instagram'])['igAccountId'] === undefined) {
      rec(byo['instagram'])['igAccountId'] = meta['instagramAccountId'];
    }
    // channels{lowercase:bool} -> per-channel enabled + core switches.
    const channelEnabled: Record<string, boolean> = {
      ...rec(input['channelEnabled']),
    } as Record<string, boolean>;
    let websiteChatEnabled =
      typeof input['websiteChatEnabled'] === 'boolean'
        ? (input['websiteChatEnabled'] as boolean)
        : undefined;
    for (const channel of INBOX_CHANNELS) {
      const value =
        channelsInput[channel.toLowerCase()] ?? channelsInput[channel];
      if (typeof value !== 'boolean') continue;
      channelEnabled[channel] = value;
      if (channel === 'WEBSITE') {
        websiteChatEnabled = value;
        rec(byo['website'])['enabled'] = value;
      } else {
        rec(byo[channel.toLowerCase()])['enabled'] = value;
      }
    }
    await this.channelSettings.updateSettings(byo);
    await this.coreSettings.update({
      ...(websiteChatEnabled !== undefined ? { websiteChatEnabled } : {}),
      ...(typeof input['greetingMessage'] === 'string'
        ? { greetingMessage: input['greetingMessage'] as string }
        : {}),
      ...(typeof input['awayMessage'] === 'string'
        ? { awayMessage: input['awayMessage'] as string }
        : {}),
      ...(typeof input['autoReplyEnabled'] === 'boolean'
        ? { autoReplyEnabled: input['autoReplyEnabled'] as boolean }
        : {}),
      ...(Object.keys(channelEnabled).length ? { channelEnabled } : {}),
    });
    return this.get();
  }
}
