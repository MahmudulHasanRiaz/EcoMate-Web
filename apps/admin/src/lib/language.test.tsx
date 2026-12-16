import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import {
  ADMIN_LANGUAGE_STORAGE_KEY,
  LanguageProvider,
  initialAdminLanguage,
  translateText,
  useAdminLanguage,
} from './language'
import languageSource from './language.tsx?raw'

describe('admin Bangla layer', () => {
  it('uses everyday transliteration, not bookish translation', () => {
    expect(translateText('Dashboard')).toBe('ড্যাশবোর্ড')
    expect(translateText('Orders')).toBe('অর্ডার')
    expect(translateText('Courier Settlement')).toBe('কুরিয়ার সেটেলমেন্ট')
    expect(translateText('Help Center')).toBe('হেল্প সেন্টার')
    expect(translateText('Sign out')).toBe('সাইন আউট')
    expect(translateText('Language')).toBe('ভাষা')
  })

  it('translates compound labels word by word', () => {
    expect(translateText('Total Orders')).toBe('মোট অর্ডার')
    expect(translateText('Search products')).toBe('খুঁজুন প্রোডাক্ট')
  })

  it('loading phrases are fully Bangla, never mixed', () => {
    expect(translateText('Loading conversations…')).toBe('কনভারসেশন লোড হচ্ছে…')
    expect(translateText('No conversations yet')).toBe('এখনো কোনো কনভারসেশন নেই')
  })

  it('covers sidebar sections, dashboard, analytics, inbox and settings', () => {
    expect(translateText('Sell')).toBe('বিক্রি')
    expect(translateText('Stock & Purchasing')).toBe('স্টক ও পারচেজ')
    expect(translateText('Access & Security')).toBe('অ্যাক্সেস ও সিকিউরিটি')
    expect(translateText('Operational KPIs')).toBe('অপারেশনাল KPI')
    expect(translateText('Payment Verifying')).toBe('পেমেন্ট ভেরিফাই হচ্ছে')
    expect(translateText('Returning Customers')).toBe('ফিরে আসা কাস্টমার')
    expect(translateText('Unread only')).toBe('শুধু না-পড়া')
    expect(translateText('Assign to me')).toBe('আমাকে অ্যাসাইন করুন')
    expect(translateText('Push to store')).toBe('স্টোরে পুশ করুন')
    expect(translateText('Terms & Conditions')).toBe('টার্মস ও কন্ডিশন')
    expect(translateText('Cash on Delivery (COD)')).toBe('ক্যাশ অন ডেলিভারি (COD)')
    expect(translateText('This Month')).toBe('এই মাস')
  })

  it('settings/general sentences are full Bangla, never word-substituted', () => {
    expect(
      translateText('General system-level configuration for your application.'),
    ).toBe('আপনার অ্যাপের জেনারেল সিস্টেম সেটিংস।')
    expect(translateText('Enable maintenance mode for the storefront')).toBe(
      'স্টোরফ্রন্টের জন্য মেইনটেন্যান্স মোড চালু করুন',
    )
    expect(translateText('Accounting Module')).toBe('অ্যাকাউন্টিং মডিউল')
    expect(translateText('Search Engine Indexing')).toBe('সার্চ ইঞ্জিন ইনডেক্সিং')
    expect(translateText('Appearance')).toBe('চেহারা')
    expect(translateText('Not In')).toBe('এখনো ইন করেননি')
    // An uncovered sentence stays English rather than broken mixed Bangla.
    expect(
      translateText('Enable the new feature for all of your customers today.'),
    ).toBe('Enable the new feature for all of your customers today.')
  })

  it('residual sweep: sales-channels, connect wizard, inbox', () => {
    // Header counts are JSX fragments, one text node each.
    expect(translateText('connected')).toBe('কানেক্ট করা আছে')
    expect(translateText('need attention')).toBe('নজর দেওয়া দরকার')
    expect(translateText('stores total')).toBe('মোট স্টোর')
    expect(translateText('Could not update sync setting')).toBe(
      'সিঙ্ক সেটিং আপডেট করা যায়নি',
    )
    expect(translateText('is not in your licence')).toBe('আপনার লাইসেন্সে নেই')
    expect(translateText('Enter a valid shop domain')).toBe('সঠিক shop ডোমেইন দিন')
    expect(translateText('Enter a valid store URL')).toBe('সঠিক স্টোর URL দিন')
    expect(translateText('Connect with Shopify')).toBe('Shopify দিয়ে কানেক্ট করুন')
    expect(
      translateText('Or connect manually with your own credentials below.'),
    ).toBe('অথবা নিচে আপনার নিজের ক্রেডেনশিয়াল দিয়ে ম্যানুয়ালি কানেক্ট করুন।')
    expect(translateText('Already registered as “')).toBe('আগেই রেজিস্টার করা আছে “')
    expect(
      translateText('” — reconnect to the existing store instead.'),
    ).toBe('” — তার বদলে আগের স্টোরেই আবার কানেক্ট করুন।')
    expect(
      translateText(
        'Webhooks could not be registered — order pull sync still works; re-run from store settings',
      ),
    ).toBe(
      'Webhook রেজিস্টার করা যায়নি — অর্ডার pull সিঙ্ক এখনো চলবে; স্টোর সেটিংস থেকে আবার চালান',
    )
    expect(translateText('Open:')).toBe('খোলা:')
    expect(translateText('Unassigned:')).toBe('অ্যাসাইন হয়নি:')
    expect(translateText('Conversation thread')).toBe('কনভারসেশনের থ্রেড')
    expect(translateText('Add a tag')).toBe('ট্যাগ যোগ করুন')
    expect(translateText('Message. Long press to react.')).toBe(
      'মেসেজ। রিয়্যাক্ট করতে লম্বা চাপ দিন।',
    )
    expect(translateText('Close reactions')).toBe('রিয়্যাকশন বন্ধ করুন')
    expect(translateText('Shortcut')).toBe('শর্টকাট')
    expect(translateText('Cancel edit')).toBe('এডিট ক্যানসেল করুন')
    expect(translateText('Save changes')).toBe('বদল সেভ করুন')
    expect(translateText('About Unified Inbox')).toBe('ইউনিফাইড ইনবক্স সম্পর্কে')
    expect(translateText('inbox is not included in your current plan.')).toBe(
      'ইনবক্স আপনার বর্তমান প্ল্যানে নেই।',
    )
    expect(translateText('Enable Messenger')).toBe('চালু করুন Messenger')
  })

  it('never touches user data', () => {
    expect(translateText('sales@ecomate.bd')).toBe('sales@ecomate.bd')
    expect(translateText('https://example.com/orders')).toBe(
      'https://example.com/orders',
    )
    expect(translateText('+880 1712-345678')).toBe('+880 1712-345678')
    expect(translateText('Panjabi Club Premium')).toBe('Panjabi Club Premium')
    // Numbers stay Latin digits (rendered by Inter, never a Bangla font).
    expect(translateText('1,250')).toBe('1,250')
  })
})

function Probe() {
  const { language, setLanguage } = useAdminLanguage()
  return (
    <div>
      <span data-testid='lang'>{language}</span>
      <span data-testid='label'>Orders</span>
      <input data-testid='search' placeholder='Search products' />
      <span data-testid='protected' data-no-translate>
        Orders
      </span>
      <button type='button' onClick={() => setLanguage('bn')}>
        to-bn
      </button>
      <button type='button' onClick={() => setLanguage('en')}>
        to-en
      </button>
    </div>
  )
}

describe('LanguageProvider framework', () => {
  beforeEach(() => {
    localStorage.removeItem(ADMIN_LANGUAGE_STORAGE_KEY)
    document.documentElement.lang = 'en'
    document.documentElement.classList.remove('admin-lang-bn')
  })

  afterEach(() => {
    localStorage.removeItem(ADMIN_LANGUAGE_STORAGE_KEY)
    document.documentElement.lang = 'en'
    document.documentElement.classList.remove('admin-lang-bn')
  })

  it('boot key matches the index.html pre-paint script', () => {
    // index.html reads this exact key before first paint; renaming it
    // here without the inline script would reintroduce the flash.
    expect(ADMIN_LANGUAGE_STORAGE_KEY).toBe('ecomate-admin-language')
    expect(initialAdminLanguage()).toBe('en')
    localStorage.setItem(ADMIN_LANGUAGE_STORAGE_KEY, 'bn')
    expect(initialAdminLanguage()).toBe('bn')
  })

  it('stored Bangla applies on mount (no English first paint state)', async () => {
    localStorage.setItem(ADMIN_LANGUAGE_STORAGE_KEY, 'bn')
    const screen = await render(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    )
    await expect.element(screen.getByTestId('lang')).toHaveTextContent('bn')
    await expect.element(screen.getByTestId('label')).toHaveTextContent('অর্ডার')
    expect(document.documentElement.lang).toBe('bn')
    expect(document.documentElement.classList.contains('admin-lang-bn')).toBe(true)
  })

  it('switch persists, translates attrs/dynamic nodes, and restores English', async () => {
    const screen = await render(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    )
    await screen.getByRole('button', { name: 'to-bn' }).click()
    expect(localStorage.getItem(ADMIN_LANGUAGE_STORAGE_KEY)).toBe('bn')
    await expect.element(screen.getByTestId('label')).toHaveTextContent('অর্ডার')
    await expect
      .element(screen.getByTestId('search'))
      .toHaveAttribute('placeholder', 'খুঁজুন প্রোডাক্ট')
    // data-no-translate user content is never touched.
    await expect.element(screen.getByTestId('protected')).toHaveTextContent('Orders')

    // Dynamic content (dialogs/toasts added later) is translated too.
    const toast = document.createElement('div')
    toast.textContent = 'Dashboard'
    document.body.appendChild(toast)
    await vi.waitFor(() => expect(toast.textContent).toBe('ড্যাশবোর্ড'))

    await screen.getByRole('button', { name: 'to-en' }).click()
    expect(localStorage.getItem(ADMIN_LANGUAGE_STORAGE_KEY)).toBe('en')
    await expect.element(screen.getByTestId('label')).toHaveTextContent('Orders')
    // Placeholder restores the exact English original.
    await expect
      .element(screen.getByTestId('search'))
      .toHaveAttribute('placeholder', 'Search products')
    expect(document.documentElement.lang).toBe('en')
    toast.remove()
  })
})

describe('dictionary integrity', () => {
  it('PHRASES and WORDS have no duplicate keys (TS1117 guard)', () => {
    // Duplicate keys fail admin tsc (TS1117) but only surface in CI;
    // catch dictionary-merge duplicates in the test run too.
    const entry =
      /(?:(['"])((?:\\.|(?!\1).)*)\1|(?<![\w$])([A-Za-z_$][\w$]*))\s*:\s*(['"])((?:\\.|(?!\4).)*)\4/g
    for (const name of ['PHRASES', 'WORDS']) {
      const start = languageSource.indexOf(`const ${name}`)
      expect(start).toBeGreaterThanOrEqual(0)
      const open = languageSource.indexOf('{', start)
      let depth = 0
      let end = open
      for (; end < languageSource.length; end++) {
        if (languageSource[end] === '{') depth++
        else if (languageSource[end] === '}' && --depth === 0) break
      }
      const body = languageSource.slice(open, end)
      const seen = new Set<string>()
      const duplicates: string[] = []
      for (const match of body.matchAll(entry)) {
        const key = match[2] ?? match[3]
        if (seen.has(key)) duplicates.push(key)
        seen.add(key)
      }
      expect(duplicates, `${name} duplicate keys`).toEqual([])
      expect(seen.size).toBeGreaterThan(100)
    }
  })
})
