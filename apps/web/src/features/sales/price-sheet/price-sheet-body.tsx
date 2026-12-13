import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { PriceSheetView } from '@vento/shared'
import { DownloadIcon, InfoIcon, LoaderCircleIcon, PaletteIcon, Share2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { brandingQuery } from '@/features/branding/branding-queries'
import { client } from '@/lib/orpc'
import { canShareFiles } from '@/lib/pdf-share'
import { LinkSection } from './link-section'
import { priceSheetHtmlQuery } from './price-sheet-queries'
import { leftOutLine, listLine, PRICE_SHEET_COPY } from './price-sheet-words'
import { useSheetPdf } from './use-sheet-pdf'

/**
 * One project's sheet: where its prices come from and what was left out (staff only, never on
 * the sheet), the sheet itself as buyers get it, the PDF and the share link.
 */
export function PriceSheetBody({ view }: { view: PriceSheetView }) {
  const ready = view.state === 'ready'
  const leftOut = leftOutLine(view.leftOut)
  const pdf = useSheetPdf(
    () => client.sales.priceSheet.pdf({ projectId: view.project.id }),
    `${view.project.name} price sheet.pdf`,
    view.project.name,
  )
  const message =
    view.state === 'no_list'
      ? PRICE_SHEET_COPY.noList(view.project.name)
      : view.state === 'none_available'
        ? PRICE_SHEET_COPY.noneAvailable
        : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 text-[13px]">
        {view.list && <p>{listLine(view.list)}</p>}
        {leftOut && <p className="text-muted-foreground">{leftOut}</p>}
        {view.leftOut.needsParcel && (
          <p className="text-muted-foreground">{PRICE_SHEET_COPY.needsParcel}</p>
        )}
      </div>
      {message && (
        <p
          role="status"
          className="flex gap-2.5 rounded-lg border bg-muted/40 px-3.5 py-3 text-[13px] leading-relaxed"
        >
          <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {message}
        </p>
      )}
      {view.can.editBranding && <BrandingNudge />}
      {view.state !== 'no_list' && <Preview projectId={view.project.id} />}
      <div className="flex flex-wrap gap-2">
        {canShareFiles() && (
          <Button
            type="button"
            disabled={!ready || pdf.busy !== null}
            aria-busy={pdf.busy === 'share' || undefined}
            onClick={pdf.share}
            className="max-md:h-11 max-md:flex-1"
          >
            {pdf.busy === 'share' ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <Share2Icon aria-hidden />
            )}
            {PRICE_SHEET_COPY.share}
          </Button>
        )}
        <Button
          type="button"
          variant={canShareFiles() ? 'outline' : 'default'}
          disabled={!ready || pdf.busy !== null}
          aria-busy={pdf.busy === 'download' || undefined}
          onClick={pdf.download}
          className="max-md:h-11 max-md:flex-1"
        >
          {pdf.busy === 'download' ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <DownloadIcon aria-hidden />
          )}
          {PRICE_SHEET_COPY.download}
        </Button>
      </div>
      <p aria-live="polite" className="sr-only">
        {pdf.busy ? PRICE_SHEET_COPY.making : ''}
      </p>
      <LinkSection view={view} canShareLinks={view.can.manageLink} />
    </div>
  )
}

/**
 * The sheet as the public page draws it, in a sandboxed frame (no scripts, no access out). A
 * fixed 3:4 page that takes no pointer input, so scrolling the sheet never gets caught inside it;
 * the whole thing is the PDF.
 */
function Preview({ projectId }: { projectId: string }) {
  const html = useQuery(priceSheetHtmlQuery(projectId))
  if (html.isError && !html.data) {
    return <p className="text-[13px] text-muted-foreground">{PRICE_SHEET_COPY.previewFailed}</p>
  }
  if (!html.data) return <Skeleton aria-hidden className="aspect-[3/4] w-full rounded-lg" />
  return (
    <iframe
      title={`${PRICE_SHEET_COPY.preview}: ${PRICE_SHEET_COPY.title}`}
      srcDoc={html.data.html}
      sandbox=""
      className="pointer-events-none aspect-[3/4] w-full rounded-lg border bg-document"
    />
  )
}

/** Only for those who can change branding, and only while there's no logo to show. */
function BrandingNudge() {
  const branding = useQuery(brandingQuery())
  if (!branding.data || branding.data.logoUrl) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
      <PaletteIcon aria-hidden className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1">{PRICE_SHEET_COPY.nudge}</span>
      <Link
        to="/settings/branding"
        className="font-semibold text-link hover:text-link-hover hover:underline"
      >
        {PRICE_SHEET_COPY.goToBranding}
      </Link>
    </p>
  )
}
