import { useQuery } from '@tanstack/react-query'
import type { GrnRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useRef } from 'react'
import { orpc } from '@/lib/orpc'

/** Links last 5 minutes; read them again a little before. */
const LINKS_FRESH_MS = 4 * 60_000

/**
 * The delivery note photos (`goods.photoLinks`, signed through the receipt's project): thumbnails
 * that open full size in a new tab. A thumbnail whose link ran out asks for fresh links, once.
 */
export function ReceiptPhotos({ receipt }: { receipt: GrnRow }) {
  const online = useOnline()
  const count = receipt.photos.length
  const links = useQuery({
    ...orpc.projects.goods.photoLinks.queryOptions({
      input: { receiptId: receipt.id },
      staleTime: LINKS_FRESH_MS,
      retry: 1,
    }),
    enabled: count > 0 && online,
  })
  // Once: a photo that still won't load after fresh links isn't asked for again and again.
  const renewed = useRef(false)
  const renew = () => {
    if (renewed.current) return
    renewed.current = true
    void links.refetch()
  }
  if (count === 0) return null
  const photos = links.data?.photos ?? []
  return (
    <section aria-labelledby="receipt-photos" className="flex flex-col gap-2">
      <h3 id="receipt-photos" className="font-semibold text-[13px]">
        Delivery note {count === 1 ? 'photo' : `photos (${count})`}
      </h3>
      {/* Answered with no links (none ready, or not ours to see): say so, never skeletons forever. */}
      {links.isError || (!online && !links.data) || (links.isSuccess && photos.length === 0) ? (
        <p className="text-muted-foreground text-xs">
          {online
            ? "The photos couldn't load. Close and open this delivery to try again."
            : "You're offline. The photos show when you reconnect."}
        </p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.length === 0
            ? receipt.photos.map((p) => (
                <li key={p.fileId}>
                  <Skeleton className="aspect-square w-full rounded-lg" />
                </li>
              ))
            : photos.map((p, i) => (
                <li key={p.fileId}>
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block aspect-square overflow-hidden rounded-lg border bg-muted outline-hidden transition-opacity hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <img
                      src={p.thumbUrl}
                      alt={`Delivery note ${i + 1} of ${count} for ${receipt.reference}. Open full size`}
                      width={200}
                      height={200}
                      loading="lazy"
                      decoding="async"
                      onError={renew}
                      className="size-full object-cover"
                    />
                  </a>
                </li>
              ))}
        </ul>
      )}
    </section>
  )
}
