import { describe, expect, it } from 'vitest'
import { featureLabel, featureLabelList } from './feature-label'

describe('featureLabel', () => {
  it('never returns the raw snake_case key', () => {
    expect(featureLabel('admin_unified_inbox')).toBe('Unified Inbox')
    expect(featureLabel('multiple_courier_accounts')).toBe('Multiple Courier Accounts')
    expect(featureLabel('email_otp_login')).toBe('Email OTP Login')
    expect(featureLabel('inbox_whatsapp')).toBe('Inbox WhatsApp')
    expect(featureLabel('migration')).toBe('Migration')
    expect(featureLabel('*')).toBe('All features')
  })

  it('bounds long lists for toast copy', () => {
    expect(
      featureLabelList([
        'admin_unified_inbox',
        'admin_stores',
        'admin_referrals',
        'admin_activity_logs',
        'admin_media_folders',
      ]),
    ).toBe('Unified Inbox, Stores, Referrals and 2 more')
  })
})
