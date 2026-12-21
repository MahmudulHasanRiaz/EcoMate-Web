import { useEffect, useState } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { gravatarUrl } from '@/lib/gravatar'
import { cn } from '@/lib/utils'

/**
 * The one person avatar for the whole admin (Boss 2026-12-21).
 *
 * Resolution everywhere a person shows — account widget, user/employee
 * profile, staff lists, assignee pickers, assigned-to, activity:
 *   1. manually set image (uploaded avatar / employee photo)
 *   2. Gravatar for the person's email (`d=404`, so no Gravatar means
 *      the initials fallback, never a generic silhouette)
 *   3. initials
 *
 * Radius is 4px (rounded-md token) per Boss's design rule.
 */

const gravatarCache = new Map<string, Promise<string | null>>()

function cachedGravatar(email: string): Promise<string | null> {
  const key = email.trim().toLowerCase()
  let pending = gravatarCache.get(key)
  if (!pending) {
    pending = gravatarUrl(key)
    gravatarCache.set(key, pending)
  }
  return pending
}

export function personInitials(
  name?: string | null,
  email?: string | null,
): string {
  const fromName = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
  if (fromName) return fromName
  const fromEmail = email?.trim()?.[0]?.toUpperCase()
  return fromEmail || '?'
}

export function PersonAvatar({
  name,
  email,
  image,
  className,
  fallbackClassName,
}: {
  name?: string | null
  email?: string | null
  /** Manually set image; always wins over Gravatar. */
  image?: string | null
  className?: string
  fallbackClassName?: string
}) {
  const [gravatar, setGravatar] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    if (!image && email) {
      cachedGravatar(email).then((url) => {
        if (live) setGravatar(url)
      })
    } else {
      setGravatar(null)
    }
    return () => {
      live = false
    }
  }, [email, image])

  const src = image || gravatar || undefined
  return (
    <Avatar className={cn('rounded-md', className)}>
      {src && <AvatarImage src={src} alt={name ?? ''} className='object-cover' />}
      <AvatarFallback className={cn('rounded-md', fallbackClassName)}>
        {personInitials(name, email)}
      </AvatarFallback>
    </Avatar>
  )
}
