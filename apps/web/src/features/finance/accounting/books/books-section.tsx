import type { ReactNode } from 'react'

export function Section({
  title,
  description,
  htmlFor,
  labelId,
  children,
}: {
  title: string
  description?: string
  htmlFor?: string
  labelId?: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-3 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-6">
      <div className="flex flex-col gap-1">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-semibold text-sm">
            {title}
          </label>
        ) : (
          <span id={labelId} className="font-semibold text-sm">
            {title}
          </span>
        )}
        {description && <p className="text-muted-foreground text-xs">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
