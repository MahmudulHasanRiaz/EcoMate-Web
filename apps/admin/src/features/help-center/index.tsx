import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Search } from 'lucide-react'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useAdminLanguage } from '@/lib/language'
import { getHelpContent, type HelpTopic } from './content'

/**
 * Help Center — tutorials in the admin UI language: Bangla content in
 * Bangla mode, English translations of the same topics in English mode
 * (content.ts). The Main block is data-no-translate because this page
 * renders the right language itself; the DOM Bangla layer must not
 * rewrite it (its restore pass would also clobber the English text
 * when switching back from Bangla).
 */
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
  const { language } = useAdminLanguage()
  const { chrome, topics, moreHelp } = useMemo(
    () => getHelpContent(language),
    [language],
  )
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(topics[0].id)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return topics
    return topics.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q) ||
        t.steps.some((s) => s.toLowerCase().includes(q)),
    )
  }, [query, topics])

  return (
    <>
      <Header fixed><GlobalSearchBar className='me-auto' /><ThemeSwitch /><ProfileDropdown /></Header>
      <Main className='flex flex-1 flex-col gap-4' data-no-translate>
        <h2 className='text-2xl font-bold tracking-tight'>{chrome.heading}</h2>
        <div className='relative max-w-md'>
          <Search className='absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={chrome.searchPlaceholder}
            className='rounded-[4px] pl-9'
            aria-label={chrome.searchAriaLabel}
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
          <p className='text-sm text-muted-foreground'>{chrome.emptyMessage}</p>
        )}
        <div className='flex flex-wrap gap-2'>
          {moreHelp.map((item) => (
            <Link
              key={item.to}
              to={item.to as never}
              className='rounded-[4px] border px-3 py-1.5 text-sm font-medium text-primary hover:bg-surface-hover'
            >
              {item.label}
            </Link>
          ))}
        </div>
      </Main>
    </>
  )
}
