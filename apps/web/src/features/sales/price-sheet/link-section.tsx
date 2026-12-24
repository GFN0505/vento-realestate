import { useQueryClient } from '@tanstack/react-query'
import type { PriceSheetLink, PriceSheetView } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { CopyIcon, LinkIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { priceSheetQuery } from './price-sheet-queries'
import { PRICE_SHEET_COPY } from './price-sheet-words'

const UNDO_MS = 8_000

type Props = { view: PriceSheetView; canShareLinks: boolean }

/** A live link: on, and not yet turned off. */
const live = (link: PriceSheetLink | null) => (link && !link.turnedOffAt ? link : null)

/**
 * The share link (decision 0044): one live, revocable address per project. **Create link** →
 * **Copy link** / **Share link**; **Turn off link** works at once, with Undo bringing back the
 * same address. Only Sales edit sees the controls; the server refuses everyone else.
 */
export function LinkSection({ view, canShareLinks }: Props) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<'create' | 'off' | null>(null)
  const urlId = useId()
  const link = live(view.link)
  const key = priceSheetQuery(view.project.id).queryKey
  const put = (next: PriceSheetLink) =>
    queryClient.setQueryData(
      key,
      (old: PriceSheetView | undefined) => old && { ...old, link: next },
    )

  async function act(kind: 'create' | 'off', job: () => Promise<void>) {
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    setPending(kind)
    try {
      await job()
    } catch (error) {
      toastApiErrorAt(error, SALES_TOAST)
    } finally {
      setPending(null)
    }
  }

  const create = () =>
    act('create', async () => {
      put((await client.sales.priceSheet.createLink({ projectId: view.project.id })).link)
      toast.success(PRICE_SHEET_COPY.linkCreated, SALES_TOAST)
    })

  const turnOff = () =>
    act('off', async () => {
      const off = (await client.sales.priceSheet.turnOffLink({ projectId: view.project.id })).link
      put(off)
      toast(PRICE_SHEET_COPY.linkOff, {
        ...SALES_TOAST,
        duration: UNDO_MS,
        action: {
          label: 'Undo',
          onClick: () =>
            void act('off', async () => {
              put((await client.sales.priceSheet.restoreLink({ linkId: off.id })).link)
              toast.success(PRICE_SHEET_COPY.linkRestored, SALES_TOAST)
            }),
        },
      })
    })

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(PRICE_SHEET_COPY.linkCopied, SALES_TOAST)
    } catch {
      toast.error(PRICE_SHEET_COPY.copyFailed, SALES_TOAST)
      document.getElementById(urlId)?.focus()
    }
  }

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  return (
    <section aria-labelledby={`${urlId}-title`} className="flex flex-col gap-3 border-t pt-5">
      <div className="flex flex-col gap-1">
        <h3 id={`${urlId}-title`} className="font-heading font-semibold text-[15px]">
          {PRICE_SHEET_COPY.linkTitle}
        </h3>
        <p className="text-[13px] text-muted-foreground">{PRICE_SHEET_COPY.linkExplainer}</p>
      </div>
      {!canShareLinks ? (
        <p className="text-[13px] text-muted-foreground">
          {link
            ? PRICE_SHEET_COPY.linkCreatedBy(link.createdByName, link.createdAt)
            : PRICE_SHEET_COPY.linkManagedBy}
        </p>
      ) : link ? (
        <>
          {link.url ? (
            <Input
              id={urlId}
              readOnly
              value={link.url}
              aria-label={PRICE_SHEET_COPY.linkTitle}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-[13px]"
            />
          ) : (
            <p className="text-[13px]">{PRICE_SHEET_COPY.linkUnreadable}</p>
          )}
          <p className="text-muted-foreground text-xs">
            {PRICE_SHEET_COPY.linkCreatedBy(link.createdByName, link.createdAt)}
          </p>
          <div className="flex flex-wrap gap-2">
            {link.url && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void copy(link.url ?? '')}
                className="max-md:h-11"
              >
                <CopyIcon aria-hidden />
                {PRICE_SHEET_COPY.copyLink}
              </Button>
            )}
            {link.url && canShare && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void navigator
                    .share({ title: view.project.name, url: link.url ?? '' })
                    .catch(() => {})
                }
                className="max-md:h-11"
              >
                <Share2Icon aria-hidden />
                {PRICE_SHEET_COPY.shareLink}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={pending !== null}
              aria-busy={pending === 'off' || undefined}
              onClick={() => void turnOff()}
              className="text-muted-foreground max-md:h-11"
            >
              {pending === 'off' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {PRICE_SHEET_COPY.turnOff}
            </Button>
          </div>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={pending !== null || view.state === 'no_list' || !view.can.share}
          aria-busy={pending === 'create' || undefined}
          onClick={() => void create()}
          className="self-start max-md:h-11"
        >
          {pending === 'create' ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <LinkIcon aria-hidden />
          )}
          {PRICE_SHEET_COPY.createLink}
        </Button>
      )}
    </section>
  )
}
