import type { ReactNode } from 'react'

/** One of a receipt's facts: the label left (above on phones), the value beside it. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="shrink-0 text-muted-foreground text-xs sm:w-32 sm:text-[13px]">{label}</dt>
      <dd className="min-w-0 text-[13px] tabular-nums">{children}</dd>
    </div>
  )
}
