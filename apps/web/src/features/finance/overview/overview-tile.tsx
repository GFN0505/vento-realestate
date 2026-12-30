import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { ChevronDownIcon, CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { type CSSProperties, type ReactNode, useId, useState } from 'react'
import { StatCard } from '@/components/stat-card'
import { type CompanyLine, type Figure, OVERVIEW_COPY } from './overview-words'

/** The whole card is the link: the label's ::after covers it, so the card reads as one target. */
export const STRETCHED_LINK =
  'rounded-sm outline-hidden after:absolute after:inset-0 after:z-0 after:rounded-xl after:content-[""]'

type Props = {
  /** The figure's name, for the group around it. */
  name: string
  icon: ReactNode
  /** The label as a link (`STRETCHED_LINK`), opening the page behind the figure. */
  label: ReactNode
  value: Figure
  lines: readonly string[]
  /** Under All companies: each company's figure. */
  companies: readonly CompanyLine[]
  /** Rows every tile's list holds (the longest list's), so dividers line up across tiles. */
  companyRows?: number
  /** A next step inside the card (above the link), e.g. Record receipt when nothing is in. */
  action?: ReactNode
  /** Lines in the warning tone: "Posting stopped for …". */
  warnings?: readonly string[]
  /** Lines in the problem tone (rose): "WHT to NRS was due 21 Dec 2026". */
  alerts?: readonly string[]
}

/**
 * One overview figure (boards Finance and FinanceMobile, the KPI strip): a StatCard whose label
 * links to the page behind it. The short figure shows; its exact amount is read out and shown
 * on hover. Nothing is cut off: lines wrap and figures stay whole.
 */
export function OverviewTile({
  name,
  icon,
  label,
  value,
  lines,
  companies,
  companyRows = 0,
  action,
  warnings = [],
  alerts = [],
}: Props) {
  return (
    // A named group so the tile reads as one figure; a fieldset would imply a form.
    // biome-ignore lint/a11y/useSemanticElements: no form here, so no fieldset.
    <div
      role="group"
      aria-label={name}
      className={cn(
        'group flex rounded-xl transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lift motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        'has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-solid has-[a:focus-visible]:outline-offset-2',
      )}
    >
      <StatCard
        icon={icon}
        label={label}
        value={
          <>
            <span aria-hidden title={value.exact} className="whitespace-nowrap">
              {value.short}
            </span>
            <span className="sr-only">{value.exact}</span>
          </>
        }
        detail={
          <span className="flex flex-col gap-0.5">
            {lines.map((line, i) => (
              <span key={line} className={cn(i === 0 && 'text-[13px] text-foreground/80')}>
                {line}
              </span>
            ))}
            {alerts.map((a) => (
              <span key={a} className="flex items-start gap-1.5 font-medium text-status-rose-fg">
                <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {a}
              </span>
            ))}
            {warnings.map((w) => (
              <span key={w} className="flex items-start gap-1.5 font-medium text-status-amber-fg">
                <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {w}
              </span>
            ))}
            {action && <span className="relative z-10 mt-2.5 self-start">{action}</span>}
          </span>
        }
        chart={
          companies.length > 1 ? (
            <ByCompany lines={companies} rows={Math.max(companyRows, companies.length)} />
          ) : undefined
        }
        className="w-full group-hover:border-input-hover"
      />
    </div>
  )
}

/** Each company's figure: open on a computer, behind a disclosure on a phone. */
function ByCompany({ lines, rows }: { lines: readonly CompanyLine[]; rows: number }) {
  const phone = useMediaQuery(PHONE_QUERY)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? !phone
  const id = useId()
  return (
    // mt-auto: at the card's foot whatever is above it. Folded on a phone, the row drops the
    // card's last few pixels so it doesn't sit in a band of empty space.
    <div
      className={cn(
        'relative z-10 mt-auto flex flex-col gap-1.5 border-t pt-2.5',
        !open && '-mb-2',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setChosen(!open)}
        className="-mx-1 flex min-h-11 items-center justify-between gap-2 rounded-sm px-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em] outline-hidden hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid md:min-h-7"
      >
        {OVERVIEW_COPY.byCompany}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-4 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <ul
        id={id}
        hidden={!open}
        // Rows of 20 px and 4 px gaps: side by side (from 768 px), a shorter list keeps the
        // longest one's height. Stacked on a phone, each list is its own height.
        style={{ '--company-rows': `${rows * 20 + (rows - 1) * 4}px` } as CSSProperties}
        className="flex flex-col gap-1 text-[13px] md:min-h-(--company-rows)"
      >
        {lines.map((l) => (
          <li key={l.key} className="flex h-5 items-baseline justify-between gap-3">
            <span title={l.name} className="min-w-0 truncate text-muted-foreground">
              {l.name}
            </span>
            <span className="shrink-0 font-medium tabular-nums">
              <span aria-hidden title={l.value.exact}>
                {l.value.short}
              </span>
              <span className="sr-only">{l.value.exact}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
