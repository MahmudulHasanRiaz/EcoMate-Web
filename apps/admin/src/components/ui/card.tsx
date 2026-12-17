import * as React from 'react'
import { PageInfo } from '@/components/page-info'
import { cn } from '@/lib/utils'

function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card'
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-lg border bg-card py-3 text-card-foreground shadow-card',
        className
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-header'
      className={cn(
        '@container/card-header flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-3.5 sm:px-4 [.border-b]:pb-3 [&>[data-slot=card-action]]:ms-auto',
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-title'
      className={cn('min-w-0 text-[15px] leading-snug font-semibold', className)}
      {...props}
    />
  )
}

/**
 * Explanatory card descriptions live behind an info (i) affordance, not as
 * visible text under every title (owner UX rule: text reduction, clean
 * minimal admin). Plain-string descriptions collapse to the icon; the text
 * stays in the tooltip and for screen readers. Dynamic/data children
 * (counts, names, interpolated values) and `visible` descriptions render
 * as before.
 */
function CardDescription({
  className,
  children,
  visible,
  ...props
}: React.ComponentProps<'div'> & { visible?: boolean }) {
  const text =
    typeof children === 'string'
      ? children.trim()
      : Array.isArray(children) &&
          children.every((c) => typeof c === 'string')
        ? children.join('').trim()
        : null
  if (!visible && text && text.length >= 20) {
    return (
      <div data-slot='card-description' className={cn('flex h-5 shrink-0 items-center', className)} {...props}>
        <PageInfo text={text} className='size-5 [&_svg]:size-3.5' />
        <span className='sr-only'>{text}</span>
      </div>
    )
  }
  return (
    <div
      data-slot='card-description'
      className={cn('w-full text-sm text-muted-foreground', className)}
      {...props}
    >
      {children}
    </div>
  )
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-action'
      className={cn(
        'col-start-2 row-span-2 row-start-1 self-start justify-self-end',
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-content'
      className={cn('min-w-0 px-3.5 sm:px-4', className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-footer'
      className={cn('flex flex-wrap items-center gap-2 px-3.5 sm:px-4 [.border-t]:pt-3', className)}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
