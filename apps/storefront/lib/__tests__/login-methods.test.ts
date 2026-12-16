import { describe, expect, it } from "vitest";
import {
  normaliseLoginMethods,
  normalizeBdPhone,
  enabledSocialProviders,
  availableSignInMethods,
  DEFAULT_LOGIN_METHODS,
} from "../login-methods";

describe("storefront login methods", () => {
  it("defaults to password + social, no OTP (old backend / fetch failure)", () => {
    expect(normaliseLoginMethods(null)).toEqual(DEFAULT_LOGIN_METHODS);
    expect(availableSignInMethods(normaliseLoginMethods(null))).toEqual(["password"]);
  });

  it("offers OTP only when the backend enables it", () => {
    const m = normaliseLoginMethods({ password: true, emailOtp: true, phoneOtp: true });
    expect(availableSignInMethods(m)).toEqual(["password", "email-otp", "phone-otp"]);
  });

  it("lockout protection: all-off payload keeps password on", () => {
    const m = normaliseLoginMethods({
      password: false,
      emailOtp: false,
      phoneOtp: false,
      social: { google: false, github: false, facebook: false },
    });
    expect(m.password).toBe(true);
  });
});


describe('backend payload shape + phone normalization', () => {
  it('social array lists only configured providers; twoFactor field', () => {
    const m = normaliseLoginMethods({
      password: true,
      emailOtp: false,
      phoneOtp: true,
      social: [{ id: 'google', label: 'Google' }],
      twoFactor: true,
    })
    expect(enabledSocialProviders(m)).toEqual(['google'])
    expect(m.twoFactorTotp).toBe(true)
  })
  it('normalizeBdPhone to +880 form', () => {
    expect(normalizeBdPhone('01712345678')).toBe('+8801712345678')
    expect(normalizeBdPhone('8801712345678')).toBe('+8801712345678')
    expect(normalizeBdPhone('+880 1712-345678')).toBe('+8801712345678')
  })
})
