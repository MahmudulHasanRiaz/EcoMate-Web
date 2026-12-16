import {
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
import type { AdminLanguage } from '@/lib/language'

/**
 * Help Center content — same topics in Bangla and English; the page
 * renders whichever matches the admin UI language (useAdminLanguage).
 * Every topic maps to a page that exists in this admin today; menu
 * names are quoted exactly as they appear in the sidebar so staff can
 * find them. No multi-tenant-only features.
 */
interface HelpTopicSource {
  id: string
  icon: LucideIcon
  /** Bangla title (shown in Bangla UI mode). */
  title: string
  keywords: string
  /** Bangla steps (shown in Bangla UI mode). */
  steps: string[]
  link?: { label: string; to: string }
  /** English translation of the same topic (shown in English UI mode). */
  en: { title: string; steps: string[]; linkLabel?: string }
}

/** A topic resolved to one UI language, ready to render. */
export type HelpTopic = Omit<HelpTopicSource, 'en'>

const TOPICS: HelpTopicSource[] = [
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
    en: {
      title: 'Order Management',
      steps: [
        'Go to All Orders in the left menu — every order in one place.',
        'Click an order to open its details: customer information, products, delivery charge and total amount.',
        'Move the order status step by step — for example confirm, packing, dispatch, delivery. Keeping statuses accurate keeps reports accurate too.',
        'If someone starts checkout but does not finish the order, you will find it in Incomplete Leads — call them to complete the order.',
        'When a product comes back use Returns, and to replace one use Exchanges — stock and money will reconcile on their own.',
      ],
      linkLabel: 'Open All Orders',
    },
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
    en: {
      title: 'Products & Catalog',
      steps: [
        'Add a new product from All Products: give it a name, price, photos and description.',
        'If it has variations like size or colour, create variants inside the product — each can have its own price and stock.',
        'Setting up Categories, Brands, Tags and Attributes first makes adding products faster, and easier to find on the website.',
        'Use Size Charts for clothing measurements — customers see the measurements right on the product page.',
        'To sell several products together as a package, create Combos. Use Media Gallery to upload and organise photos.',
      ],
      linkLabel: 'Open All Products',
    },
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
    en: {
      title: 'Stock & Inventory',
      steps: [
        'The Stock page shows at a glance how many pieces of each product you have.',
        'If stock goes up or down, correct it from Adjustments — writing the reason makes reconciling easier later.',
        'With multiple warehouses, keep separate stock in Warehouses and move items between them with Transfers when needed.',
        'See the money value of stock in Valuation, and when stock changed in Movement History.',
        'When you buy goods from a supplier, keep the records with Suppliers and Purchase Orders.',
      ],
      linkLabel: 'Open Stock',
    },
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
    en: {
      title: 'Dispatch & Courier',
      steps: [
        'To send confirmed orders, go to Dispatch List — you can book the courier from there.',
        'Scanning the barcode with Scanner while packing reduces the risk of sending the wrong product.',
        'If you suspect a duplicate order from the same customer, check it in Duplication Review.',
        'When the courier company returns money, reconcile it in Courier Settlement — how much came for which order, all recorded.',
        'To change courier account details, go to the Courier section in Settings.',
      ],
      linkLabel: 'Open Dispatch List',
    },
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
    en: {
      title: 'Payments & Refunds',
      steps: [
        'The Payments page has records of every payment — both cash on delivery and online payments.',
        'To return money to a customer, refund from Refunds so it is recorded properly in the accounts.',
        'To turn bKash or another payment gateway on or off, go to the Gateways section in Settings.',
        'A gateway that is not set up is not shown to customers on the website — so before turning one on, enter the details carefully and place a test order.',
      ],
      linkLabel: 'Open Payments',
    },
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
    en: {
      title: 'Coupons, Campaigns & Referrals',
      steps: [
        'Create coupon codes from Coupons & Discounts: how much money or percent off, the expiry date and how many times it can be used — set it all there.',
        'Use Campaigns for offers that run for a specific period.',
        'Turn on the referral programme on the Referrals page: when a customer sends the link to a friend, who gets how much reward is set right there.',
        'If the reward amount is 0, no coupon will be created — set the amount first, then turn the programme on.',
        'Giving the reward after delivery is complete is safer, because cash-on-delivery orders can come back.',
      ],
      linkLabel: 'Open Coupons & Discounts',
    },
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
    en: {
      title: 'Customers',
      steps: [
        'The Customers page has every customer\'s information and their order history.',
        'Put numbers that repeatedly place fake orders on the Blocked list — no more orders will come from that number.',
        'See customer reviews on the Reviews page and publish or hide them as needed.',
        'Enquiries that come from the website are in Support Enquiries.',
      ],
      linkLabel: 'Open Customers',
    },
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
    en: {
      title: 'Store Settings',
      steps: [
        'In the General section of Settings, set the store name, phone, email and address — these are what show on the website.',
        'Change the logo and colours in the Branding section.',
        'Set the delivery charge and free-delivery conditions in the Shipping section.',
        'Arrange what shows on the homepage from Homepage, and which links are in the menu from the Menu section.',
        'After changing settings, open the website and check it yourself once — what the customer sees is the real test.',
      ],
      linkLabel: 'Open Settings',
    },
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
    en: {
      title: 'Staff & Access',
      steps: [
        'Add staff information from All Employees.',
        'Decide who can work in which section with Access Presets — give each person only as much permission as they need.',
        'Attendance, leave and salary work is in the HR section: Attendance, Leave, Payroll.',
        'When a staff member leaves, turn off their access so nobody can get in with the old login.',
      ],
      linkLabel: 'Open All Employees',
    },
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
    en: {
      title: 'Backup & License',
      steps: [
        'Take regular backups from Backup & Restore — if something goes wrong, you can return to the previous state.',
        'Always take a backup before any big change.',
        'Which features your package includes is shown in the License section of Settings.',
        'If a feature does not appear in the menu, first check whether it is in your license — if not, contact support.',
      ],
      linkLabel: 'Open Backup & Restore',
    },
  },
]

const MORE_HELP = [
  { label: 'মার্কেটিং হেল্প', labelEn: 'Marketing Help', to: '/op/marketing/help' },
  { label: 'HR হেল্প', labelEn: 'HR Help', to: '/hr/help' },
  { label: 'অ্যানালিটিক্স হেল্প', labelEn: 'Analytics Help', to: '/mon/analytics/help' },
]

export interface HelpChrome {
  heading: string
  searchPlaceholder: string
  searchAriaLabel: string
  emptyMessage: string
}

const CHROME: Record<AdminLanguage, HelpChrome> = {
  bn: {
    heading: 'হেল্প সেন্টার',
    searchPlaceholder: 'কী খুঁজছেন? যেমন: অর্ডার, কুরিয়ার, কুপন',
    searchAriaLabel: 'হেল্প খুঁজুন',
    emptyMessage: 'কিছু পাওয়া যায়নি — অন্য শব্দ দিয়ে খুঁজে দেখুন।',
  },
  en: {
    heading: 'Help Center',
    searchPlaceholder: 'What are you looking for? e.g. orders, courier, coupons',
    searchAriaLabel: 'Search help',
    emptyMessage: 'Nothing found — try a different word.',
  },
}

/** Help Center content resolved to the current admin UI language. */
export function getHelpContent(language: AdminLanguage) {
  const en = language === 'en'
  return {
    chrome: CHROME[language],
    topics: TOPICS.map(
      (topic): HelpTopic =>
        en
          ? {
              ...topic,
              title: topic.en.title,
              steps: topic.en.steps,
              link:
                topic.link && topic.en.linkLabel
                  ? { label: topic.en.linkLabel, to: topic.link.to }
                  : topic.link,
            }
          : topic,
    ),
    moreHelp: MORE_HELP.map((item) => ({
      label: en ? item.labelEn : item.label,
      to: item.to,
    })),
  }
}
