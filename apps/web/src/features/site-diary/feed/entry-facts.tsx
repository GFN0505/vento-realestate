import { DIARY_DELAY_REASON_LABELS, type DiaryDetail, timeLostText } from '@vento/shared'
import type { ReactNode } from 'react'
import { coordinatesText } from '../location/use-location'
import { DIARY_COPY, dateTimeText, loggedForText, workersText } from './feed-words'

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted-foreground text-xs sm:text-[13px]">{term}</dt>
      <dd className="text-[13px] tabular-nums">{children}</dd>
    </div>
  )
}

/** "6.4698° N, 3.5852° E · within 12 m". */
const placeText = (l: { lat: number; lng: number; accuracyM: number }) =>
  `${coordinatesText(l)} · within ${l.accuracyM.toLocaleString('en-NG')} m`

/**
 * The entry's facts: workers, then only what carries information: a delay, where the phone was,
 * and when it reached Vento Real Estate if that's not when it was written (plan §14 risk 3). The
 * area and day are the sheet's title, so they aren't repeated.
 */
export function EntryFacts({ entry, project }: { entry: DiaryDetail; project: ReactNode }) {
  const loggedFor = loggedForText(entry)
  const saved = dateTimeText(entry.savedOnDeviceAt)
  const received = dateTimeText(entry.receivedAt)
  return (
    <div className="flex flex-col gap-2.5">
      <dl className="flex flex-col gap-2.5">
        {project && <Fact term="Project">{project}</Fact>}
        <Fact term="Workers on site">{workersText(entry.workers)}</Fact>
        {entry.delay && (
          <Fact term="Delay">
            <span className="font-semibold text-status-amber-fg">
              {DIARY_DELAY_REASON_LABELS[entry.delay.reason]} ·{' '}
              {timeLostText(entry.delay.minutesLost)}
            </span>
            {entry.delay.note && (
              <span className="block whitespace-pre-line text-muted-foreground">
                {entry.delay.note}
              </span>
            )}
          </Fact>
        )}
        {entry.location && <Fact term="Location">{placeText(entry.location)}</Fact>}
        <Fact term="Written by">{entry.author.name}</Fact>
        <Fact term="Saved on the phone">
          {saved}
          {entry.queued && <span className="text-muted-foreground"> · offline</span>}
          {loggedFor && <span className="block text-muted-foreground text-xs">{loggedFor}</span>}
        </Fact>
        {received !== saved && <Fact term="Reached Vento Real Estate">{received}</Fact>}
      </dl>
      {entry.deviceClockAdjusted && (
        <p className="text-muted-foreground text-xs leading-relaxed">{DIARY_COPY.clockNote}</p>
      )}
    </div>
  )
}
