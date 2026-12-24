import type { DiaryRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { issueBadgeText, issueTone } from '../issues/issue-words'
import {
  delayText,
  entryByline,
  loggedForText,
  photoAlt,
  syncText,
  workersText,
} from './feed-words'

type Props = {
  row: DiaryRow
  /** Across projects, each entry names its project. */
  showProject: boolean
  onOpen: (id: string) => void
  /** Preload the entry sheet's code when someone heads for an entry. */
  onIntent: () => void
  /** A thumbnail's link ended before the feed refreshed. */
  onLinkExpired: () => void
}

const THUMB = 160

/**
 * One diary entry in the feed (board ProjectDetail, Site diary): who, when and where, the work
 * in two lines, up to three thumbnails, the workers, any delay and how it arrived. The whole
 * card opens the entry's sheet; the byline is the button, stretched over the card.
 */
export function FeedItem({ row, showProject, onOpen, onIntent, onLinkExpired }: Props) {
  const sync = syncText(row)
  const loggedFor = loggedForText(row)
  const more = row.photoCount - row.thumbs.length
  return (
    <article className="relative flex flex-col gap-2.5 rounded-[10px] border bg-card p-3.5 transition-colors hover:border-input-hover has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-solid sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-semibold text-[13px] tabular-nums">
          <button
            type="button"
            onClick={() => onOpen(row.id)}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="text-left outline-hidden after:absolute after:inset-0 after:rounded-[10px] after:content-['']"
          >
            {entryByline(row)}
          </button>
        </h3>
        {row.issue && (
          <StatusBadge tone={issueTone(row.issue.type, row.issue.status)}>
            {issueBadgeText(row.issue.type, row.issue.status)} issue
          </StatusBadge>
        )}
      </div>
      {showProject && (
        <p className="-mt-1.5 truncate text-muted-foreground text-xs">{row.project.name}</p>
      )}
      <p className="line-clamp-2 whitespace-pre-line text-[13px] leading-normal">{row.workDone}</p>
      {row.thumbs.length > 0 && (
        <ul
          aria-label={`${row.photoCount} photos`}
          className="grid grid-cols-3 gap-2 sm:grid-cols-4"
        >
          {row.thumbs.map((t, i) => (
            <li
              key={t.photoId}
              className="relative aspect-4/3 overflow-hidden rounded-lg border bg-muted"
            >
              <img
                src={t.url}
                alt={photoAlt(row, i, row.photoCount)}
                width={THUMB}
                height={THUMB * 0.75}
                loading="lazy"
                decoding="async"
                onError={onLinkExpired}
                className="size-full object-cover"
              />
              {i === row.thumbs.length - 1 && more > 0 && (
                <span className="absolute right-1.5 bottom-1.5 rounded-md border bg-card px-1.5 font-semibold text-[11px] text-foreground leading-5 tabular-nums">
                  +{more}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-x-3.5 gap-y-1 text-muted-foreground text-xs tabular-nums">
        <span>{workersText(row.workers)}</span>
        {row.delay && (
          <span className="font-semibold text-status-amber-fg">{delayText(row.delay)}</span>
        )}
        {sync && <span>{sync}</span>}
        {loggedFor && <span>{loggedFor}</span>}
      </p>
    </article>
  )
}
