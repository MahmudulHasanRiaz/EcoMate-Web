import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ChevronRight,
  Search,
  ShoppingCart,
  Package,
  Boxes,
  Truck,
  Wallet,
  Percent,
  Users,
  Settings,
  ShieldCheck,
  HardDrive,
  type LucideIcon,
} from 'lucide-react'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

/**
 * Help Center — Bangla tutorials for the single-tenant admin (Boss Q10:
 * Bangla help stays). Every topic maps to a page that exists in this
 * admin today; menu names are quoted exactly as they appear in the
 * sidebar so staff can find them. No multi-tenant-only features.
 */
interface HelpTopic {
  id: string
  icon: LucideIcon
  title: string
  keywords: string
  steps: string[]
  link?: { label: string; to: string }
}

const TOPICS: HelpTopic[] = [
  {
    id: 'orders',
    icon: ShoppingCart,
    title: 'অর্ডার ম্যানেজমেন্ট',
    keywords: 'order অর্ডার স্ট্যাটাস status incomplete lead return exchange রিটার্ন',
    steps: [
      'বাম পাশের মেনু থেকে All Orders এ যান — সব অর্ডার এক জায়গায় দেখতে পাবেন।',
      'কোনো অর্ডারে ক্লিক করলে বিস্তারিত খুলবে: কাস্টমারের তথ্য, প্রোডাক্ট, ডেলিভারি চার্জ আর মোট টাকা।',
      'অর্ডারের স্ট্যাটাস ধাপে ধাপে বদলান — যেমন কনফার্ম, প্যাকিং, ডিসপ্যাচ, ডেলিভারি। স্ট্যাটাস ঠিকমতো বদলালে রিপোর্টও ঠিক থাকে।',
      'কেউ চেকআউট শুরু করে অর্ডার শেষ না করলে সেটা Incomplete Leads এ পাবেন — ফোন করে অর্ডারটা সম্পূর্ণ করতে পারবেন।',
      'প্রোডাক্ট ফেরত এলে Returns, বদলে দিতে হলে Exchanges থেকে কাজ করুন — স্টক আর টাকার হিসাব নিজে থেকেই মিলে যাবে।',
    ],
    link: { label: 'All Orders খুলুন', to: '/op/orders' },
  },
  {
    id: 'products',
    icon: Package,
    title: 'প্রোডাক্ট ও ক্যাটালগ',
    keywords: 'product প্রোডাক্ট category brand attribute size chart combo ছবি media',
    steps: [
      'All Products থেকে নতুন প্রোডাক্ট যোগ করুন: নাম, দাম, ছবি আর বিবরণ দিন।',
      'সাইজ বা কালারের মতো ভ্যারিয়েশন থাকলে প্রোডাক্টের ভেতরেই ভ্যারিয়েন্ট বানান — প্রতিটার আলাদা দাম আর স্টক রাখা যাবে।',
      'Categories, Brands, Tags আর Attributes আগে থেকে সাজিয়ে রাখলে প্রোডাক্ট যোগ করা দ্রুত হয়, ওয়েবসাইটেও খুঁজে পাওয়া সহজ হয়।',
      'পোশাকের মাপের জন্য Size Charts ব্যবহার করুন — কাস্টমার প্রোডাক্ট পেজেই মাপ দেখতে পাবেন।',
      'একসাথে কয়েকটা প্রোডাক্ট প্যাকেজ আকারে বিক্রি করতে Combos বানান। ছবি আপলোড আর গোছানোর জন্য Media Gallery আছে।',
    ],
    link: { label: 'All Products খুলুন', to: '/op/products' },
  },
  {
    id: 'inventory',
    icon: Boxes,
    title: 'স্টক ও ইনভেন্টরি',
    keywords: 'stock স্টক inventory warehouse গুদাম adjustment transfer',
    steps: [
      'Stock পেজে কোন প্রোডাক্টের কত পিস আছে এক নজরে দেখতে পাবেন।',
      'স্টক কম-বেশি হলে Adjustments থেকে ঠিক করুন — কারণ লিখে রাখলে পরে হিসাব মেলাতে সুবিধা হয়।',
      'একাধিক গুদাম থাকলে Warehouses থেকে আলাদা আলাদা স্টক রাখুন, দরকার হলে Transfers দিয়ে এক গুদাম থেকে আরেক গুদামে পাঠান।',
      'স্টকের টাকার মূল্য দেখতে Valuation, আর কোন স্টক কখন বদলেছে জানতে Movement History দেখুন।',
      'সরবরাহকারীর কাছ থেকে মাল কিনলে Suppliers আর Purchase Orders দিয়ে হিসাব রাখুন।',
    ],
    link: { label: 'Stock খুলুন', to: '/op/inventory' },
  },
  {
    id: 'dispatch-courier',
    icon: Truck,
    title: 'ডিসপ্যাচ ও কুরিয়ার',
    keywords: 'dispatch courier কুরিয়ার scanner settlement ডেলিভারি pathao steadfast',
    steps: [
      'কনফার্ম করা অর্ডার পাঠানোর জন্য Dispatch List এ যান — এখান থেকে কুরিয়ারে বুকিং দিতে পারবেন।',
      'প্যাকিংয়ের সময় Scanner দিয়ে বারকোড স্ক্যান করলে ভুল প্রোডাক্ট যাওয়ার ঝুঁকি কমে।',
      'একই কাস্টমারের ডুপ্লিকেট অর্ডার সন্দেহ হলে Duplication Review এ দেখে নিন।',
      'কুরিয়ার কোম্পানি টাকা ফেরত দিলে Courier Settlement এ হিসাব মেলান — কোন অর্ডারের কত টাকা এলো, সব থাকবে।',
      'কুরিয়ার অ্যাকাউন্টের তথ্য বদলাতে হলে Settings এর Courier অংশে যান।',
    ],
    link: { label: 'Dispatch List খুলুন', to: '/op/dispatch' },
  },
  {
    id: 'payments',
    icon: Wallet,
    title: 'পেমেন্ট ও রিফান্ড',
    keywords: 'payment পেমেন্ট refund রিফান্ড bkash gateway টাকা',
    steps: [
      'Payments পেজে সব পেমেন্টের হিসাব পাবেন — ক্যাশ অন ডেলিভারি আর অনলাইন পেমেন্ট দুটোই।',
      'কাস্টমারকে টাকা ফেরত দিতে হলে Refunds থেকে রিফান্ড করুন, যাতে হিসাবের খাতায় ঠিকমতো ওঠে।',
      'বিকাশ বা অন্য পেমেন্ট গেটওয়ে চালু/বন্ধ করতে Settings এর Gateways অংশে যান।',
      'যে গেটওয়ে সেটআপ করা নেই, সেটা ওয়েবসাইটে কাস্টমারকে দেখানো হয় না — তাই চালু করার আগে তথ্য ঠিকমতো দিয়ে টেস্ট অর্ডার করে দেখুন।',
    ],
    link: { label: 'Payments খুলুন', to: '/op/payments' },
  },
  {
    id: 'offers',
    icon: Percent,
    title: 'কুপন, ক্যাম্পেইন ও রেফারেল',
    keywords: 'coupon কুপন discount ছাড় campaign referral রেফারেল অফার',
    steps: [
      'Coupons & Discounts থেকে কুপন কোড বানান: কত টাকা বা কত পারসেন্ট ছাড়, মেয়াদ আর কতবার ব্যবহার করা যাবে — সব ঠিক করে দিন।',
      'নির্দিষ্ট সময়ের অফারের জন্য Campaigns ব্যবহার করুন।',
      'Referrals পেজে রেফারেল প্রোগ্রাম চালু করুন: কাস্টমার বন্ধুকে লিংক পাঠালে কে কত রিওয়ার্ড পাবেন, সেটা এখানেই ঠিক করা যায়।',
      'রিওয়ার্ডের টাকা ০ রাখলে কোনো কুপন তৈরি হবে না — আগে পরিমাণ ঠিক করে তারপর প্রোগ্রাম চালু করুন।',
      'ডেলিভারি সম্পূর্ণ হওয়ার পর রিওয়ার্ড দেওয়াই নিরাপদ, কারণ ক্যাশ অন ডেলিভারিতে অর্ডার ফেরত আসতে পারে।',
    ],
    link: { label: 'Coupons & Discounts খুলুন', to: '/op/coupons' },
  },
  {
    id: 'customers',
    icon: Users,
    title: 'কাস্টমার',
    keywords: 'customer কাস্টমার blocked review support enquiry',
    steps: [
      'Customers পেজে সব কাস্টমারের তথ্য আর তাদের অর্ডারের ইতিহাস পাবেন।',
      'বারবার ভুয়া অর্ডার করা নম্বর Blocked তালিকায় রাখুন — তাহলে ওই নম্বর থেকে আর অর্ডার আসবে না।',
      'কাস্টমারের দেওয়া রিভিউ Reviews পেজে দেখুন আর প্রয়োজনে প্রকাশ/লুকান।',
      'ওয়েবসাইট থেকে আসা জিজ্ঞাসা Support Enquiries এ পাবেন।',
    ],
    link: { label: 'Customers খুলুন', to: '/op/customers' },
  },
  {
    id: 'settings',
    icon: Settings,
    title: 'দোকানের সেটিংস',
    keywords: 'settings সেটিংস general branding logo shipping delivery charge homepage menu',
    steps: [
      'Settings এর General অংশে দোকানের নাম, ফোন, ইমেইল আর ঠিকানা ঠিক করুন — এগুলোই ওয়েবসাইটে দেখায়।',
      'Branding অংশে লোগো আর রঙ বদলান।',
      'ডেলিভারি চার্জ আর ফ্রি ডেলিভারির শর্ত Shipping অংশে ঠিক করুন।',
      'হোমপেজে কী দেখাবে সেটা Homepage, আর মেনুতে কোন লিংক থাকবে সেটা Menu অংশ থেকে সাজান।',
      'সেটিংস বদলানোর পর ওয়েবসাইট খুলে নিজে একবার দেখে নিন — কাস্টমার যা দেখবে, সেটাই আসল পরীক্ষা।',
    ],
    link: { label: 'Settings খুলুন', to: '/mon/settings/general' },
  },
  {
    id: 'users-access',
    icon: ShieldCheck,
    title: 'কর্মী ও অ্যাক্সেস',
    keywords: 'employee কর্মী user access preset permission অনুমতি hr',
    steps: [
      'All Employees থেকে কর্মীদের তথ্য যোগ করুন।',
      'কে কোন অংশে কাজ করতে পারবে, সেটা Access Presets দিয়ে ঠিক করুন — যার যতটুকু দরকার, ততটুকুই অনুমতি দিন।',
      'হাজিরা, ছুটি আর বেতনের কাজ HR অংশে: Attendance, Leave, Payroll।',
      'কর্মী চাকরি ছাড়লে তার অ্যাক্সেস বন্ধ করে দিন, যাতে পুরনো লগইন দিয়ে কেউ ঢুকতে না পারে।',
    ],
    link: { label: 'All Employees খুলুন', to: '/hr/employees' },
  },
  {
    id: 'backup-license',
    icon: HardDrive,
    title: 'ব্যাকআপ ও লাইসেন্স',
    keywords: 'backup ব্যাকআপ restore license লাইসেন্স নিরাপত্তা',
    steps: [
      'Backup & Restore থেকে নিয়মিত ব্যাকআপ নিন — কোনো সমস্যা হলে আগের অবস্থায় ফিরে যাওয়া যাবে।',
      'বড় কোনো বদলের আগে অবশ্যই একটা ব্যাকআপ নিয়ে রাখুন।',
      'আপনার প্যাকেজে কোন কোন ফিচার আছে, সেটা Settings এর License অংশে দেখতে পাবেন।',
      'কোনো ফিচার মেনুতে না দেখলে আগে লাইসেন্সে সেটা আছে কিনা দেখুন — না থাকলে সাপোর্টে যোগাযোগ করুন।',
    ],
    link: { label: 'Backup & Restore খুলুন', to: '/mon/backup' },
  },
]

const MORE_HELP = [
  { label: 'মার্কেটিং হেল্প', to: '/op/marketing/help' },
  { label: 'HR হেল্প', to: '/hr/help' },
  { label: 'অ্যানালিটিক্স হেল্প', to: '/mon/analytics/help' },
]

function TopicCard({ topic, open, onToggle }: { topic: HelpTopic; open: boolean; onToggle: () => void }) {
  const Icon = topic.icon
  return (
    <Card className='rounded-[4px]'>
      <button
        onClick={onToggle}
        aria-expanded={open}
        className='flex w-full items-center gap-3 px-4 py-3 text-left'
      >
        <span className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-primary/10 text-primary'>
          <Icon className='h-4 w-4' />
        </span>
        <span className='flex-1 text-sm font-semibold'>{topic.title}</span>
        <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <CardContent className='space-y-3 border-t px-4 py-3'>
          <ol className='space-y-2'>
            {topic.steps.map((step, i) => (
              <li key={i} className='flex gap-3 text-sm leading-relaxed text-muted-foreground'>
                <span className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground'>
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          {topic.link && (
            <Link to={topic.link.to as never} className='inline-block text-sm font-medium text-primary hover:underline'>
              {topic.link.label}
            </Link>
          )}
        </CardContent>
      )}
    </Card>
  )
}

export function HelpCenter() {
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(TOPICS[0].id)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return TOPICS
    return TOPICS.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q) ||
        t.steps.some((s) => s.toLowerCase().includes(q)),
    )
  }, [query])

  return (
    <>
      <Header fixed><GlobalSearchBar className='me-auto' /><ThemeSwitch /><ProfileDropdown /></Header>
      <Main className='flex flex-1 flex-col gap-4'>
        <h2 className='text-2xl font-bold tracking-tight'>হেল্প সেন্টার</h2>
        <div className='relative max-w-md'>
          <Search className='absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='কী খুঁজছেন? যেমন: অর্ডার, কুরিয়ার, কুপন'
            className='rounded-[4px] pl-9'
            aria-label='হেল্প খুঁজুন'
          />
        </div>
        <div className='grid gap-3 lg:grid-cols-2'>
          {visible.map((topic) => (
            <TopicCard
              key={topic.id}
              topic={topic}
              open={openId === topic.id}
              onToggle={() => setOpenId(openId === topic.id ? null : topic.id)}
            />
          ))}
        </div>
        {visible.length === 0 && (
          <p className='text-sm text-muted-foreground'>কিছু পাওয়া যায়নি — অন্য শব্দ দিয়ে খুঁজে দেখুন।</p>
        )}
        <div className='flex flex-wrap gap-2'>
          {MORE_HELP.map((item) => (
            <Link
              key={item.to}
              to={item.to as never}
              className='rounded-[4px] border px-3 py-1.5 text-sm font-medium text-primary hover:bg-muted/60'
            >
              {item.label}
            </Link>
          ))}
        </div>
      </Main>
    </>
  )
}
