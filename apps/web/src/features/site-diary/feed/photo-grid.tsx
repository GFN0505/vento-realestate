import type { DiaryDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { EyeOffIcon } from 'lucide-react'
import { coordinatesText } from '../location/use-location'
import { photoAlt } from './feed-words'

type Props = {
  entry: DiaryDetail
  /** Hide or restore: null when the viewer can't, or is offline. */
  onHide: ((photoId: string) => void) | null
  onRestore: ((photoId: string) => void) | null
  onOpen: (photoId: string) => void
  /** A thumbnail's link ended before the entry refreshed. */
  onLinkExpired: () => void
}

// 44 px square on phones (a thumb's target); a quiet link on desktop.
const small =
  'inline-flex min-h-8 shrink-0 items-center justify-center rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11 max-md:min-w-11 max-md:px-2'

/** "30 Nov 2026 · 6.4698° N, 3.5852° E": the date, and where only when the photo says. */
function captionOf(photo: DiaryDetail['photos'][number]): string {
  return [
    photo.takenAt ? formatDate(photo.takenAt) : null,
    photo.location ? coordinatesText(photo.location) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The entry's photos in position order. A visible one opens full size (a fresh link); a hidden
 * one is never linked and shows "Photo hidden · {reason}" with Restore for whoever may.
 */
export function PhotoGrid({ entry, onHide, onRestore, onOpen, onLinkExpired }: Props) {
  const count = entry.photos.length
  return (
    <ul aria-label={`${count} photos`} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {entry.photos.map((photo, i) => (
        <li key={photo.id} className="flex min-w-0 flex-col gap-1">
          {photo.hidden ? (
            <div className="flex aspect-4/3 flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted px-2 text-center">
              <EyeOffIcon aria-hidden className="size-4 text-muted-foreground" />
              <span className="line-clamp-3 text-[11px] text-muted-foreground leading-snug">
                Photo hidden · {photo.hidden.reason}
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onOpen(photo.id)}
              className="group relative aspect-4/3 overflow-hidden rounded-lg border bg-muted outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              {photo.thumbUrl && (
                <img
                  src={photo.thumbUrl}
                  alt={`${photoAlt(entry, i, count)}. Open full size`}
                  width={200}
                  height={150}
                  loading="lazy"
                  decoding="async"
                  onError={onLinkExpired}
                  className="size-full object-cover transition-opacity group-hover:opacity-90"
                />
              )}
            </button>
          )}
          <div className="flex min-h-8 items-center justify-between gap-1 text-[11px] text-muted-foreground max-md:min-h-11">
            <span
              className="truncate"
              title={photo.hidden ? undefined : captionOf(photo) || undefined}
            >
              {photo.hidden
                ? `Hidden by ${photo.hidden.byName}, ${formatDate(photo.hidden.at)}`
                : captionOf(photo)}
            </span>
            {photo.hidden
              ? onRestore && (
                  <button
                    type="button"
                    aria-label={`Restore photo ${i + 1}`}
                    onClick={() => onRestore(photo.id)}
                    className={small}
                  >
                    Restore
                  </button>
                )
              : onHide && (
                  <button
                    type="button"
                    aria-label={`Hide photo ${i + 1}`}
                    onClick={() => onHide(photo.id)}
                    className={small}
                  >
                    Hide
                  </button>
                )}
          </div>
        </li>
      ))}
    </ul>
  )
}
