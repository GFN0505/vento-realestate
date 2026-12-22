import { CameraIcon, ImagesIcon, RotateCwIcon, XIcon } from 'lucide-react'
import { useRef } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import type { Photos } from './use-photos'

const ACCEPT = 'image/jpeg,image/png,image/heic,image/heif'

const tile =
  'flex aspect-square flex-col items-center justify-center gap-1 rounded-[10px] font-semibold text-xs outline-hidden transition-opacity focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:opacity-80 disabled:opacity-50 [&_svg]:size-6'

type Words = {
  /** The field's id stem and visible name: "diary-photos", "Photos". */
  id: string
  label: string
  hint: string
  /** "Site shot 2 of this entry". */
  alt: (n: number) => string
  /** "No location" on a photo without one: site shots only (a delivery note's place doesn't matter). */
  location?: boolean
}

const DIARY_WORDS: Words = {
  id: 'diary-photos',
  label: 'Photos',
  hint: 'Photograph the work; avoid faces where you can. Photos are compressed to save data.',
  alt: (n) => `Site shot ${n} of this entry`,
}

/**
 * Photos (board SiteDiaryMobile): camera first, a gallery pick, and each photo with remove ×.
 * The receive form uses it for the delivery note (its own words and a refused-save `error`).
 */
export function PhotosField({
  photos,
  words = DIARY_WORDS,
  error,
}: {
  photos: Photos
  words?: Words
  error?: string
}) {
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const full = photos.photos.length >= photos.max
  const problem = photos.problem ?? error
  const take = (input: HTMLInputElement) => {
    photos.add(Array.from(input.files ?? []))
    // The same photo can be picked again after removing it.
    input.value = ''
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span id={words.id} className="font-semibold text-[13px]">
          {words.label}
        </span>
        {photos.photos.length > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {photos.photos.length} of {photos.max}
          </span>
        )}
      </div>
      <ul
        aria-labelledby={words.id}
        aria-describedby={problem ? `${words.id}-problem` : undefined}
        className="grid grid-cols-3 gap-2 sm:grid-cols-4"
      >
        <li>
          <button
            type="button"
            disabled={full}
            aria-invalid={error && !photos.photos.length ? true : undefined}
            onClick={() => camera.current?.click()}
            className={`${tile} w-full border bg-card text-foreground hover:bg-muted`}
          >
            <CameraIcon aria-hidden strokeWidth={1.8} className="text-brand" />
            Camera
          </button>
        </li>
        <li>
          <button
            type="button"
            disabled={full}
            onClick={() => gallery.current?.click()}
            className={`${tile} w-full border bg-card text-foreground hover:bg-muted`}
          >
            <ImagesIcon aria-hidden strokeWidth={1.8} />
            Gallery
          </button>
        </li>
        {photos.photos.map((photo, i) => (
          <li key={photo.key} className="relative">
            {photo.status === 'failed' ? (
              <button
                type="button"
                onClick={() => photos.retry(photo.key)}
                aria-label={`Photo ${i + 1} ${photo.failure === 'unreadable' ? "couldn't be read" : "couldn't be prepared"}. Try again`}
                className={`${tile} w-full border border-destructive/40 border-dashed bg-card px-1 text-center text-destructive hover:bg-muted`}
              >
                <RotateCwIcon aria-hidden strokeWidth={1.8} />
                <span>Try again</span>
                <span className="font-normal text-[11px] text-muted-foreground leading-tight">
                  {photo.failure === 'unreadable' ? "Couldn't read" : 'Not prepared'}
                </span>
              </button>
            ) : photo.status === 'preparing' || !photo.url ? (
              <Skeleton className="aspect-square w-full rounded-[10px]">
                <span className="sr-only">Preparing photo {i + 1}</span>
              </Skeleton>
            ) : (
              <img
                src={photo.url}
                alt={words.alt(i + 1)}
                width={400}
                height={400}
                className="aspect-square w-full rounded-[10px] border object-cover"
              />
            )}
            {words.location !== false && photo.prepared?.locationSource === 'none' && (
              <span className="absolute bottom-1.5 left-1.5 rounded bg-card/90 px-1.5 py-0.5 font-semibold text-[10px] text-muted-foreground">
                No location
              </span>
            )}
            <button
              type="button"
              aria-label={`Remove photo ${i + 1}`}
              onClick={() => photos.remove(photo.key)}
              className="absolute -top-1.5 -right-1.5 flex size-11 items-center justify-center rounded-full outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex size-7 items-center justify-center rounded-full border bg-card shadow-sm">
                <XIcon aria-hidden className="size-4" />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p id={`${words.id}-problem`} role="alert" className="text-destructive text-xs empty:hidden">
        {problem}
      </p>
      <p className="text-muted-foreground text-xs leading-relaxed">{words.hint}</p>
      <input
        ref={camera}
        type="file"
        accept={ACCEPT}
        capture="environment"
        multiple
        hidden
        onChange={(e) => take(e.currentTarget)}
      />
      <input
        ref={gallery}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        aria-label="Pick photos"
        onChange={(e) => take(e.currentTarget)}
      />
    </div>
  )
}
