/**
 * Outbound channel adapters (Phase 6 WS-B): Messenger / Instagram
 * Send API + WhatsApp Cloud API, using the client's OWN tokens from
 * BYO settings. WS-A core calls send() via its outbound hook and
 * persists the returned externalMessageId.
 *
 * Window rules (Meta): Messenger/Instagram free-form replies need
 * the 24h standard messaging window (messaging_type RESPONSE);
 * a staff manual reply may use MESSAGE_TAG/HUMAN_AGENT up to 7 days.
 * WhatsApp free-form needs the 24h customer service window; outside
 * it only an approved template may be sent (error 131047 otherwise).
 * Window-closed is surfaced as ChannelWindowClosedError with the
 * template fallback, never silently queued or retried.
 */
import { Injectable } from '@nestjs/common';
import {
  ChannelNotConfiguredError,
  ChannelProviderError,
  ChannelWindowClosedError,
  HUMAN_AGENT_WINDOW_MS,
  isWithinWindow,
  type OutboundSendInput,
  type OutboundSendResult,
} from './channel-contract';
import {
  channelReadiness,
  inboxGraphVersion,
  InboxChannelSettingsService,
  type InboxChannelApps,
} from './inbox-channel-settings.service';

type FetchFn = typeof fetch;

@Injectable()
export class ChannelAdaptersService {
  /** Injectable for unit tests; production uses global fetch. */
  fetchFn: FetchFn = fetch;

  constructor(private readonly settings: InboxChannelSettingsService) {}

  async send(input: OutboundSendInput): Promise<OutboundSendResult> {
    const apps = await this.settings.getApps();
    if (!channelReadiness(apps, input.channel).configured) {
      throw new ChannelNotConfiguredError(input.channel);
    }
    switch (input.channel) {
      case 'MESSENGER':
      case 'INSTAGRAM':
        return this.sendMetaDm(apps, input);
      case 'WHATSAPP':
        return this.sendWhatsApp(apps, input);
      default:
        // WEBSITE is WS-D/core realtime; TIKTOK placeholder only.
        throw new ChannelNotConfiguredError(input.channel);
    }
  }

  private async sendMetaDm(
    apps: InboxChannelApps,
    input: OutboundSendInput,
  ): Promise<OutboundSendResult> {
    const isIg = input.channel === 'INSTAGRAM';
    const page = isIg
      ? null
      : (apps.messenger.pages.find(
          (p) => p.pageId === input.externalAccountId && p.pageAccessToken,
        ) ?? apps.messenger.pages.find((p) => p.pageAccessToken));
    const accountId = isIg ? apps.instagram.igAccountId! : page!.pageId;
    const token = isIg ? apps.instagram.accessToken! : page!.pageAccessToken!;

    const inWindow = isWithinWindow(input.lastInboundAt);
    const humanAgentOk =
      !inWindow &&
      input.humanAgent === true &&
      isWithinWindow(input.lastInboundAt, new Date(), HUMAN_AGENT_WINDOW_MS);
    if (!inWindow && !humanAgentOk) {
      throw new ChannelWindowClosedError(input.channel, null);
    }

    const message: Record<string, unknown> = input.attachment
      ? {
          attachment: {
            type: input.attachment.kind,
            payload: { url: input.attachment.url, is_reusable: true },
          },
        }
      : { text: input.text ?? '' };

    const body = await this.graphPost(apps, `/${accountId}/messages`, token, {
      recipient: { id: input.recipientId },
      messaging_type: humanAgentOk ? 'MESSAGE_TAG' : 'RESPONSE',
      ...(humanAgentOk ? { tag: 'HUMAN_AGENT' } : {}),
      message,
      // reply_to is a TOP-LEVEL sibling of message (MT live finding
      // 2026-12-15: inside message Meta rejects it, #100).
      ...(input.replyToExternalMessageId
        ? { reply_to: { mid: input.replyToExternalMessageId } }
        : {}),
    });
    return {
      channel: input.channel,
      externalMessageId: String(body['message_id'] ?? ''),
    };
  }

  private async sendWhatsApp(
    apps: InboxChannelApps,
    input: OutboundSendInput,
  ): Promise<OutboundSendResult> {
    const inWindow = isWithinWindow(input.lastInboundAt);
    let payload: Record<string, unknown>;
    if (input.template) {
      payload = {
        type: 'template',
        template: {
          name: input.template.name,
          language: { code: input.template.languageCode },
          ...(input.template.bodyParameters?.length
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: input.template.bodyParameters.map((text) => ({
                      type: 'text',
                      text,
                    })),
                  },
                ],
              }
            : {}),
        },
      };
    } else if (!inWindow) {
      throw new ChannelWindowClosedError('WHATSAPP', {
        required: true,
        defaultTemplateName: apps.whatsapp.defaultTemplateName,
        defaultTemplateLanguage: apps.whatsapp.defaultTemplateLanguage,
      });
    } else if (input.attachment) {
      const kind = input.attachment.kind === 'file' ? 'document' : input.attachment.kind;
      payload = { type: kind, [kind]: { link: input.attachment.url } };
    } else {
      payload = { type: 'text', text: { body: input.text ?? '' } };
    }
    if (input.replyToExternalMessageId) {
      payload['context'] = { message_id: input.replyToExternalMessageId };
    }

    const body = await this.graphPost(
      apps,
      `/${apps.whatsapp.phoneNumberId}/messages`,
      apps.whatsapp.accessToken!,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.recipientId.replace(/^\+/, '').replace(/[\s-]/g, ''),
        ...payload,
      },
    );
    const messages = Array.isArray(body['messages']) ? body['messages'] : [];
    return {
      channel: 'WHATSAPP',
      externalMessageId: String(
        (messages[0] as Record<string, unknown> | undefined)?.['id'] ?? '',
      ),
    };
  }

  private async graphPost(
    apps: InboxChannelApps,
    path: string,
    token: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const url = `https://graph.facebook.com/${inboxGraphVersion(apps)}${path}`;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new ChannelProviderError(
        `Meta Graph request failed: ${error instanceof Error ? error.message : String(error)}`,
        null,
        true,
      );
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw mapMetaError(res.status, body);
    return body;
  }
}

/** Map Graph error codes to staff-actionable, retry-aware errors. */
export function mapMetaError(
  httpStatus: number,
  body: Record<string, unknown>,
): ChannelProviderError {
  const err = (body['error'] ?? {}) as Record<string, unknown>;
  const code = typeof err['code'] === 'number' ? err['code'] : null;
  const subcode =
    typeof err['error_subcode'] === 'number' ? err['error_subcode'] : null;
  const detail = String(
    (err['error_data'] as Record<string, unknown> | undefined)?.['details'] ??
      err['message'] ??
      `Meta Graph HTTP ${httpStatus}`,
  );
  if (code === 131047) {
    return new ChannelProviderError(
      'WhatsApp 24-hour window closed (131047). Send an approved template instead.',
      code,
      false,
      'window_closed',
    );
  }
  if (code !== null && code >= 132000 && code < 133000) {
    return new ChannelProviderError(
      `WhatsApp template error (${code}): ${detail}`,
      code,
      false,
      'template',
    );
  }
  if (code === 10 && (subcode === 2018278 || subcode === 2534022)) {
    return new ChannelProviderError(
      'Message sent outside the allowed messaging window.',
      code,
      false,
      'window_closed',
    );
  }
  if (code === 190 || httpStatus === 401) {
    return new ChannelProviderError(
      'Provider access token is invalid or expired. Reconnect the channel in Inbox settings.',
      code,
      false,
      'auth',
    );
  }
  if (code === 613 || code === 80007 || code === 130429 || httpStatus === 429) {
    return new ChannelProviderError(
      `Meta rate limit (${code ?? httpStatus}). Retry later.`,
      code,
      true,
      'rate_limit',
    );
  }
  return new ChannelProviderError(detail, code, httpStatus >= 500);
}
