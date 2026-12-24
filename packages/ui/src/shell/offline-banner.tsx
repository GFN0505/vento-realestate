import { useQueryClient } from '@tanstack/react-query'
import { useMatches } from '@tanstack/react-router'
import { useState } from 'react'
import { probe, useOnline } from '../lib/connection'
import { Button } from '../ui/button'

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /**
     * The page says what happens offline itself (the diary and receive forms): the shell's banner
     * stays out, and the strip names what saves on the phone (`deliveries` on the receive form).
     */
    ownOfflineBanner?: true | 'deliveries'
  }
}

/** Board OfflineBanner, without the saved-receipts line until the offline queue exists. */
export function OfflineBanner() {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [checking, setChecking] = useState(false)
  const own = useMatches({ select: (ms) => ms.some((m) => m.staticData?.ownOfflineBanner) })
  if (online || own) return null

  async function retry() {
    setChecking(true)
    const back = await probe()
    setChecking(false)
    if (back) void queryClient.refetchQueries({ type: 'active' })
  }

  return (
    <div
      role="alert"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-4 py-3 text-[13px] leading-normal"
    >
      <p>
        <b className="text-status-amber-fg">You're offline.</b> You can keep reading; saving resumes
        when you reconnect.
      </p>
      <Button
        size="sm"
        variant="outline"
        className="max-md:h-9"
        disabled={checking}
        onClick={() => void retry()}
      >
        {checking ? 'Checking…' : 'Retry now'}
      </Button>
    </div>
  )
}

/**
 * The diary form's offline line (pages with `ownOfflineBanner`): a strip hanging under the top
 * bar, out of the page's flow, so the form never moves when the signal drops or returns. It fits
 * the page's top padding at the scroll top and stays under the bar while scrolling.
 */
export function OfflineStrip() {
  const online = useOnline()
  const own = useMatches({
    select: (ms) => ms.find((m) => m.staticData?.ownOfflineBanner)?.staticData.ownOfflineBanner,
  })
  return (
    <div role="status" className="absolute inset-x-0 top-full">
      {!online && own && (
        <p className="flex h-5 items-center justify-center border-status-amber-border border-b bg-status-amber-bg px-3 font-semibold text-[11px] text-status-amber-fg">
          <span className="truncate">
            No signal. {own === 'deliveries' ? 'Deliveries' : 'Entries'} save on this phone and sync
            later.
          </span>
        </p>
      )}
    </div>
  )
}
