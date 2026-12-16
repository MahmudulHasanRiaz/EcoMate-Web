// Known-provider SMS sending for phone-OTP login (Phase 3, Q3/Q-C4).
//
// Boss's rule: known provider list ONLY, no custom-HTTP gateway; the
// client supplies their own credentials (BYO). The list and adapter
// shapes mirror multi-tenant EcoMate exactly (sms-gateway.types.ts +
// providers/*): mimsms | bulksmsbd | ummahhostbd | automas.
// UmmahHostBD has no public API docs (MT: docs-pending, never usable),
// so it is selectable but never counts as configured and refuses sends.
// Automas' endpoint URL is unpublished, so it is BYO configuration,
// guarded to public https (SSRF) exactly like MT's isPublicHttpsUrl.
//
// Credentials arrive already decrypted from login-methods.ts and are
// never logged. The OTP code itself is never logged either.
import { normalizePhone } from '../common/utils/phone-utils';

export const SMS_PROVIDERS = [
  'mimsms',
  'bulksmsbd',
  'ummahhostbd',
  'automas',
] as const;
export type SmsProviderId = (typeof SMS_PROVIDERS)[number];

export interface SmsConfig {
  provider: SmsProviderId;
  apiKey: string;
  /** MiMSMS only: panel login email (V2 auth pair is userName + apiKey). */
  username: string;
  senderId: string;
  /** Automas only: JSON API endpoint copied from the Automas panel. */
  endpoint: string;
}

function isPrivateOrReservedIp(host: string): boolean {
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h === '::1' || h === '::' ||
    h.startsWith('fe8') || h.startsWith('fe9') ||
    h.startsWith('fea') || h.startsWith('feb') ||
    h.startsWith('fc') || h.startsWith('fd')
  );
}

/** Automas endpoint guard (MT parity): https, public host, no credentials. */
export function isPublicHttpsUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host || host === 'localhost' ||
    host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || !host.includes('.')
  ) {
    return false;
  }
  return !isPrivateOrReservedIp(host);
}

export function isSmsConfigured(
  config: Partial<SmsConfig> | null | undefined,
): config is SmsConfig {
  if (!config || !config.apiKey || !config.senderId) return false;
  switch (config.provider) {
    case 'mimsms':
      return !!config.username;
    case 'bulksmsbd':
      return true;
    case 'automas':
      return !!config.endpoint && isPublicHttpsUrl(config.endpoint);
    default:
      // ummahhostbd (docs pending) and anything unknown: never usable.
      return false;
  }
}

type FetchFn = typeof fetch;

/** BD numbers are stored normalized (+8801...); providers want 8801.... */
export function toInternationalBd(phoneNumber: string): string | null {
  const normalized = normalizePhone(phoneNumber);
  return normalized ? normalized.replace(/^\+/, '') : null;
}

function safeJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function numericCode(
  parsed: Record<string, unknown> | null,
  keys: string[],
): number | null {
  if (!parsed) return null;
  for (const key of keys) {
    const value = parsed[key];
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  }
  return null;
}

async function post(
  fetchFn: FetchFn,
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ ok: boolean; status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendSmsMessage(
  config: SmsConfig,
  phoneNumber: string,
  message: string,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  const intl = toInternationalBd(phoneNumber);
  if (!intl) throw new Error('Invalid phone number for SMS');

  switch (config.provider) {
    case 'mimsms': {
      // MT MiMSMS V2: POST https://api.mimsms.com/api/V2/SMS, success
      // only on explicit numeric code 200.
      const res = await post(
        fetchFn,
        'https://api.mimsms.com/api/V2/SMS',
        { 'Content-Type': 'application/json' },
        JSON.stringify({
          apiKey: config.apiKey,
          userName: config.username,
          senderName: config.senderId,
          transactionType: 'T',
          mobileNumber: intl,
          message,
        }),
      );
      const code = numericCode(safeJson(res.text), [
        'code',
        'status',
        'response_code',
        'responseCode',
      ]);
      if (!res.ok || code !== 200) {
        throw new Error(
          `MiMSMS send failed (${code !== null ? `code ${code}` : `HTTP ${res.status}`})`,
        );
      }
      return;
    }
    case 'bulksmsbd': {
      // MT BulkSMSBD: POST form to /api/smsapi, success response_code 202.
      const params = new URLSearchParams({
        api_key: config.apiKey,
        type: 'text',
        number: intl,
        senderid: config.senderId,
        message,
      });
      const res = await post(
        fetchFn,
        'https://bulksmsbd.net/api/smsapi',
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        params.toString(),
      );
      const code = numericCode(safeJson(res.text), [
        'response_code',
        'code',
        'status',
      ]);
      if (!res.ok || code !== 202) {
        throw new Error(
          `BulkSMSBD send failed (${code !== null ? `response_code ${code}` : `HTTP ${res.status}`})`,
        );
      }
      return;
    }
    case 'automas': {
      // MT Automas: POST JSON to the configured endpoint, contacts in
      // local 01... form, success only on per-recipient status 0.
      if (!config.endpoint || !isPublicHttpsUrl(config.endpoint)) {
        throw new Error(
          'Automas API endpoint is not configured — copy it from the Automas panel into the SMS settings.',
        );
      }
      const res = await post(
        fetchFn,
        config.endpoint,
        { 'Content-Type': 'application/json' },
        JSON.stringify({
          api_key: config.apiKey,
          senderid: config.senderId,
          type: 'text',
          scheduledDateTime: '',
          msg: message,
          contacts: `0${intl.slice(3)}`,
        }),
      );
      const parsed = safeJson(res.text);
      const response = parsed?.['response'];
      const first =
        Array.isArray(response) && response.length > 0
          ? (response[0] as Record<string, unknown>)
          : null;
      const status =
        typeof first?.['status'] === 'number'
          ? (first['status'] as number)
          : typeof first?.['status'] === 'string' &&
              /^\d+$/.test(first['status'] as string)
            ? Number(first['status'])
            : null;
      if (!res.ok || status !== 0) {
        throw new Error(
          `Automas send failed (${status !== null ? `status ${status}` : `HTTP ${res.status}`})`,
        );
      }
      return;
    }
    case 'ummahhostbd':
      throw new Error(
        'UmmahHostBD API documentation is not available yet — this provider cannot send until the provider supplies its API docs.',
      );
    default:
      throw new Error(`Unknown SMS provider: ${String(config.provider)}`);
  }
}

export async function sendSmsOtp(
  config: SmsConfig,
  phoneNumber: string,
  code: string,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  // MT template (1 segment; OTP English is BTRC-allowed).
  const message = `Your EcoMate login code is ${code}. It expires in 15 minutes. Never share it.`;
  await sendSmsMessage(config, phoneNumber, message, fetchFn);
}
