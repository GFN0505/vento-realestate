import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'

/** A titled card, as board SetBranding draws Logo, Colours and the previews. */
export function BrandingSection({
  title,
  description,
  children,
  bodyClassName,
}: {
  title: string
  description?: string
  children: ReactNode
  bodyClassName?: string
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-[10px] border bg-card">
      <header className="flex flex-col gap-0.5 border-b px-4 py-3.5 sm:px-5">
        <h2 className="font-heading font-semibold text-[15px]">{title}</h2>
        {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
      </header>
      <div className={cn('flex flex-col gap-4 px-4 py-4 sm:px-5', bodyClassName)}>{children}</div>
    </section>
  )
}
