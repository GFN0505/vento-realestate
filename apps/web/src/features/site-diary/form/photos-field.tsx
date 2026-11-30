import { MAX_DIARY_PHOTOS } from '@vento/shared'
import { CameraIcon, ImagesIcon, RotateCwIcon, XIcon } from 'lucide-react'
import { useRef } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import type { Photos } from './use-photos'

const ACCEPT = 'image/jpeg,image/png,image/heic,image/heif'

const tile =
  'flex aspect-square flex-col items-center justify-center gap-1 rounded-[10px] font-semibold text-xs outline-hidden transition-opacity focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:opacity-80 disabled:opacity-50 [&_svg]:size-6'

/** Photos (board SiteDiaryMobile): camera first, a gallery pick, and each photo with remove ×. */
export function PhotosField({ photos }: { photos: Photos }) {
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const full = photos.photos.length >= MAX_DIARY_PHOTOS
  const take = (input: HTMLInputElement) => {
    photos.add(Array.from(input.files ?? []))
    // The same photo can be picked again after removing it.
    input.value = ''
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span id="diary-photos" className="font-semibold text-[13px]">
          Photos
        </span>
        {photos.photos.length > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {photos.photos.length} of {MAX_DIARY_PHOTOS}
          </span>
        )}
      </div>
      <ul aria-labelledby="diary-photos" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        <li>
          <button
            type="button"
            disabled={full}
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
                alt={`Site shot ${i + 1} of this entry`}
                width={400}
                height={400}
                className="aspect-square w-full rounded-[10px] border object-cover"
              />
            )}
            {photo.prepared?.locationSource === 'none' && (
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
      <p role="alert" className="text-destructive text-xs empty:hidden">
        {photos.problem}
      </p>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Photograph the work; avoid faces where you can. Photos are compressed to save data.
      </p>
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
