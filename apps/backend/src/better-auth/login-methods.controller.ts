// Login-methods settings endpoints (Phase 3).
//
//   GET  /auth/login-methods          public — enabled methods only,
//                                     no secrets, no configuration
//                                     detail a guest could probe.
//   GET  /auth/login-methods/settings admin — settings + configured
//                                     flags + masked SMS credentials.
//   PUT  /auth/login-methods/settings admin — update toggles and BYO
//   POST /auth/login-methods/settings/sms/test admin — BYO test send.
//                                     SMS credentials (encrypted at
//                                     rest, same AES-GCM as OAuth
//                                     secrets; masked/empty = keep).
//
// Gating: the public endpoint is ungated by design (the login screens
// must render before anyone is authenticated) but only ever lists a
// method that is enabled AND configured AND licensed. The admin
// endpoints follow the existing settings pattern (@Roles +
// @RequiresFeature('admin_settings'), like auth-settings / smtp); the
// per-method licence micros are enforced where the method is USED
// (main.ts BA-path gate + public listing), so an admin can pre-configure
// a method before its licence is issued without it becoming usable.
import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  BadRequestException,
} from '@nestjs/common';
import { FeatureFlagsService, RequiresFeature } from '@ecomate/feature-flags';
import { PrismaService } from '../prisma/prisma.service';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import {
  resolveSocialProviders,
  SOCIAL_PROVIDER_LABELS,
} from './social-providers';
import {
  LOGIN_METHODS_ALL_KEYS,
  LOGIN_METHODS_SETTING_KEY,
  LOGIN_METHOD_FEATURES,
  SMS_SETTING_KEYS,
  featureLicensed,
  resolveLoginMethodsFromRows,
  type LoginMethodsSettings,
} from './login-methods';
import {
  SMS_PROVIDERS,
  isPublicHttpsUrl,
  sendSmsMessage,
} from './sms-sender';
import { encryptAuthSecret } from '../auth-settings/crypto';

const MASKED = '********';

interface UpdateLoginMethodsBody {
  settings?: Partial<LoginMethodsSettings>;
  sms?: {
    provider?: string;
    apiKey?: string;
    username?: string;
    senderId?: string;
    endpoint?: string;
  };
}

@Controller('auth/login-methods')
export class LoginMethodsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlags: FeatureFlagsService,
  ) {}

  private async load() {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: LOGIN_METHODS_ALL_KEYS } },
      select: { key: true, value: true },
    });
    return resolveLoginMethodsFromRows(rows ?? []);
  }

  private licensed(featureKey: string): boolean {
    return featureLicensed(
      (key) => this.featureFlags.canUse(key),
      featureKey,
    );
  }

  @Public()
  @RateLimitPolicy('auth')
  @Get()
  async publicMethods() {
    const resolved = await this.load();
    const { providers } = resolved.effective.social
      ? await resolveSocialProviders()
      : { providers: [] };
    return {
      password: true,
      social: providers.map((p) => ({
        id: p.id,
        label: SOCIAL_PROVIDER_LABELS[p.id],
      })),
      emailOtp:
        resolved.effective.emailOtp &&
        this.licensed(LOGIN_METHOD_FEATURES.emailOtp),
      phoneOtp:
        resolved.effective.phoneOtp &&
        this.licensed(LOGIN_METHOD_FEATURES.phoneOtp),
      twoFactor:
        resolved.effective.twoFactor &&
        this.licensed(LOGIN_METHOD_FEATURES.twoFactor),
    };
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_settings')
  @Get('settings')
  async getSettings() {
    const resolved = await this.load();
    // Raw non-secret fields so a partially-configured provider still
    // shows what was saved (smsConfig is null until fully configured).
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: Object.values(SMS_SETTING_KEYS) } },
      select: { key: true, value: true },
    });
    const raw: Record<string, string> = {};
    for (const row of rows ?? []) raw[row.key] = row.value;
    const { providers } = await resolveSocialProviders();
    return {
      settings: resolved.settings,
      socialProviders: providers.map((p) => p.id),
      emailConfigured: resolved.emailConfigured,
      smsConfigured: resolved.smsConfigured,
      sms: {
        provider: raw[SMS_SETTING_KEYS.provider] ?? '',
        senderId: raw[SMS_SETTING_KEYS.senderId] ?? '',
        username: raw[SMS_SETTING_KEYS.username] ?? '',
        endpoint: raw[SMS_SETTING_KEYS.endpoint] ?? '',
        // Masked presence only — credentials never leave the server.
        apiKey: raw[SMS_SETTING_KEYS.apiKey] ? MASKED : '',
        hasApiKey: !!raw[SMS_SETTING_KEYS.apiKey],
        providers: [...SMS_PROVIDERS],
      },
      licensed: {
        emailOtp: this.licensed(LOGIN_METHOD_FEATURES.emailOtp),
        phoneOtp: this.licensed(LOGIN_METHOD_FEATURES.phoneOtp),
        twoFactor: this.licensed(LOGIN_METHOD_FEATURES.twoFactor),
      },
    };
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_settings')
  @Put('settings')
  async updateSettings(@Body() body: UpdateLoginMethodsBody) {
    if (!body || (!body.settings && !body.sms)) {
      throw new BadRequestException(
        'Provide settings and/or sms configuration',
      );
    }

    if (body.settings) {
      const current = (await this.load()).settings;
      const next: LoginMethodsSettings = {
        password: true,
        social:
          body.settings.social !== undefined
            ? body.settings.social === true
            : current.social,
        emailOtp:
          body.settings.emailOtp !== undefined
            ? body.settings.emailOtp === true
            : current.emailOtp,
        phoneOtp:
          body.settings.phoneOtp !== undefined
            ? body.settings.phoneOtp === true
            : current.phoneOtp,
        twoFactor:
          body.settings.twoFactor !== undefined
            ? body.settings.twoFactor === true
            : current.twoFactor,
      };
      await this.upsert(LOGIN_METHODS_SETTING_KEY, JSON.stringify(next));
    }

    if (body.sms) {
      const { provider, apiKey, username, senderId, endpoint } = body.sms;
      if (
        provider !== undefined &&
        provider !== '' &&
        !(SMS_PROVIDERS as readonly string[]).includes(provider)
      ) {
        throw new BadRequestException(
          `Unknown SMS provider. Supported: ${SMS_PROVIDERS.join(', ')}`,
        );
      }
      if (provider !== undefined) {
        await this.upsert(SMS_SETTING_KEYS.provider, provider);
      }
      if (senderId !== undefined) {
        await this.upsert(SMS_SETTING_KEYS.senderId, senderId.trim());
      }
      if (username !== undefined) {
        await this.upsert(SMS_SETTING_KEYS.username, username.trim());
      }
      if (endpoint !== undefined) {
        const value = endpoint.trim();
        if (value && !isPublicHttpsUrl(value)) {
          throw new BadRequestException(
            'SMS endpoint must be a public https URL.',
          );
        }
        await this.upsert(SMS_SETTING_KEYS.endpoint, value);
      }
      // Masked/empty secret = keep the stored value (SMTP precedent).
      if (apiKey && apiKey !== MASKED) {
        await this.upsert(SMS_SETTING_KEYS.apiKey, encryptAuthSecret(apiKey));
      }
      // apiKey above is the only SMS secret (MT provider shapes);
      // username/endpoint/senderId are plain configuration.
    }

    return this.getSettings();
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_settings')
  @Post('settings/sms/test')
  async testSms(@Body() body: { to?: string }) {
    const resolved = await this.load();
    if (!resolved.smsConfig) {
      throw new BadRequestException(
        'SMS provider is not fully configured yet.',
      );
    }
    const to = (body?.to || '').trim();
    if (!to) {
      throw new BadRequestException('Provide a phone number for the test SMS.');
    }
    try {
      await sendSmsMessage(
        resolved.smsConfig,
        to,
        'EcoMate test SMS. Your SMS provider is configured correctly.',
      );
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Test SMS failed.',
      );
    }
    return { ok: true };
  }

  private async upsert(key: string, value: string) {
    await this.prisma.systemSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
}
