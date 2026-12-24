import { Link } from '@tanstack/react-router'
import type { ProjectDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { buttonVariants } from '@vento/ui/ui/button'
import { CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { bannerText } from './banner-words'

const TONE = {
  rose: 'border-status-rose-border bg-status-rose-bg text-status-rose-fg',
  amber: 'border-status-amber-border bg-status-amber-bg text-status-amber-fg',
} as const

/**
 * Blocked parcels first (rose), then non-blocking claims (amber), each with **View parcel**
 * when the viewer can open it. They go when Land clears the claim; Projects stores nothing.
 */
export function ProjectBanners({
  project,
  canViewLand,
}: {
  project: ProjectDetail
  canViewLand: boolean
}) {
  if (project.banners.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {project.banners.map((b, i) => {
        const { tone, text } = bannerText(b)
        const Icon = tone === 'rose' ? CircleAlertIcon : TriangleAlertIcon
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: two banners can share a parcel.
            key={`${b.parcelId}:${i}`}
            role={tone === 'rose' ? 'alert' : 'status'}
            className={cn(
              'flex flex-wrap items-center gap-3 rounded-[10px] border px-4 py-3',
              TONE[tone],
            )}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            <p className="min-w-0 flex-[1_1_18rem] font-medium text-[13px] text-foreground">
              {text}
            </p>
            {canViewLand && b.parcelId && (
              <Link
                to="/land/$parcelId"
                params={{ parcelId: b.parcelId }}
                search={{ tab: 'encumbrances' }}
                preload="intent"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'max-md:h-11')}
              >
                View parcel
              </Link>
            )}
          </div>
        )
      })}
    </div>
  )
}
