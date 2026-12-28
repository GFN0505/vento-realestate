import { fxDayText, type RevaluationCompany } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { dateOptionText, REVALUATION_COPY } from './revaluation-words'

type Props = {
  company: Pick<RevaluationCompany, 'dates' | 'startOn'>
  on: string
  onDate: (on: string) => void
}

/**
 * The dates the company can revalue today (plan §2 rule 4), latest first: "31 Dec 2026",
 * "30 Nov 2026 · revalued", "At the start, 30 Nov 2026". A date from a link that can't be
 * revalued (locked, still to come) stays shown, so the page can say why.
 */
export function DateSelect({ company, on, onDate }: Props) {
  const listed = company.dates.some((d) => d.on === on)
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="reval-date" className="font-medium text-[13px]">
        {REVALUATION_COPY.date}
      </label>
      <NativeSelect
        id="reval-date"
        name="on"
        value={on}
        onChange={(e) => onDate(e.target.value)}
        className={SIZE}
      >
        {!listed && (
          <option value={on}>
            {on === company.startOn ? `At the start, ${fxDayText(on)}` : fxDayText(on)}
          </option>
        )}
        {company.dates.map((d) => (
          <option key={`${d.kind}:${d.on}`} value={d.on}>
            {dateOptionText(d)}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

const SIZE = 'max-sm:h-11 sm:w-60'

/** The Date control's own room while the company reads (label and field), so nothing moves. */
export function DateSelectSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-1.5">
      <span className="invisible font-medium text-[13px]">{REVALUATION_COPY.date}</span>
      <Skeleton className={`h-12 w-full rounded-md md:h-10 ${SIZE}`} />
    </div>
  )
}
