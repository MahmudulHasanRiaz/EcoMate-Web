/**
 * Human label for a licence feature key. Raw keys
 * (`admin_unified_inbox`) must never reach customer-facing copy —
 * toasts, locked screens and comparison tables all share this.
 */
const ACRONYMS: Record<string, string> = {
  ai: 'AI',
  api: 'API',
  cod: 'COD',
  ga4: 'GA4',
  hr: 'HR',
  otp: 'OTP',
  pos: 'POS',
  seo: 'SEO',
  sms: 'SMS',
  smtp: 'SMTP',
  tiktok: 'TikTok',
  whatsapp: 'WhatsApp',
  woocommerce: 'WooCommerce',
}

export function featureLabel(key: string): string {
  if (key === '*') return 'All features'
  if (key === 'catalogue_v2') return 'Feature catalogue'
  const words = key
    .replace(/^(admin|courier|gateway|integration|storefront)_/, '')
    .split('_')
    .filter(Boolean)
  if (words.length === 0) return key
  return words
    .map((w) => ACRONYMS[w] ?? w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** "Unified Inbox, Sales Channels and 3 more" — bounded toast copy. */
export function featureLabelList(keys: string[], max = 3): string {
  const labels = [...new Set(keys.map(featureLabel))]
  if (labels.length <= max) return labels.join(', ')
  return `${labels.slice(0, max).join(', ')} and ${labels.length - max} more`
}
