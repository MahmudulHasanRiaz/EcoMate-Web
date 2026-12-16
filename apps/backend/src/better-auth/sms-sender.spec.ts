import {
  isPublicHttpsUrl,
  isSmsConfigured,
  sendSmsOtp,
  type SmsConfig,
} from './sms-sender';

const base: SmsConfig = {
  provider: 'bulksmsbd',
  apiKey: 'key',
  username: '',
  senderId: 'EcoMate',
  endpoint: '',
};

function fakeFetch(body: unknown, ok = true, status = 200) {
  return jest.fn(async () => ({
    ok,
    status,
    text: async () => JSON.stringify(body),
  })) as unknown as typeof fetch;
}

describe('sms-sender (MT known providers only)', () => {
  it('configured rules per provider', () => {
    expect(isSmsConfigured(base)).toBe(true);
    expect(isSmsConfigured({ ...base, provider: 'mimsms' })).toBe(false);
    expect(
      isSmsConfigured({ ...base, provider: 'mimsms', username: 'a@b.c' }),
    ).toBe(true);
    expect(isSmsConfigured({ ...base, provider: 'ummahhostbd' })).toBe(false);
    expect(isSmsConfigured({ ...base, provider: 'automas' })).toBe(false);
    expect(
      isSmsConfigured({
        ...base,
        provider: 'automas',
        endpoint: 'https://sms.example.com/send',
      }),
    ).toBe(true);
    expect(
      isSmsConfigured({
        ...base,
        provider: 'automas',
        endpoint: 'http://127.0.0.1/send',
      }),
    ).toBe(false);
  });

  it('isPublicHttpsUrl rejects private/localhost/http', () => {
    expect(isPublicHttpsUrl('https://sms.example.com/x')).toBe(true);
    expect(isPublicHttpsUrl('http://sms.example.com/x')).toBe(false);
    expect(isPublicHttpsUrl('https://localhost/x')).toBe(false);
    expect(isPublicHttpsUrl('https://192.168.1.1/x')).toBe(false);
    expect(isPublicHttpsUrl('https://user:pass@sms.example.com/x')).toBe(false);
  });

  it('bulksmsbd success requires response_code 202', async () => {
    await expect(
      sendSmsOtp(base, '+8801712345678', '123456', fakeFetch({ response_code: 202 })),
    ).resolves.toBeUndefined();
    await expect(
      sendSmsOtp(base, '+8801712345678', '123456', fakeFetch({ response_code: 1007 })),
    ).rejects.toThrow(/1007/);
  });

  it('mimsms success requires code 200; ummahhostbd refuses', async () => {
    const mimsms = { ...base, provider: 'mimsms' as const, username: 'a@b.c' };
    await expect(
      sendSmsOtp(mimsms, '01712345678', '123456', fakeFetch({ code: 200 })),
    ).resolves.toBeUndefined();
    await expect(
      sendSmsOtp(
        { ...base, provider: 'ummahhostbd' },
        '+8801712345678',
        '123456',
        fakeFetch({}),
      ),
    ).rejects.toThrow(/not available yet/);
  });
});
