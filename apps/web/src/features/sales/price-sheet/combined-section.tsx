import { useQuery } from '@tanstack/react-query'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { useState } from 'react'
import { client } from '@/lib/orpc'
import { canShareFiles } from '@/lib/pdf-share'
import { combinedSheetQuery } from './price-sheet-queries'
import { combinedLeftOutLine, PRICE_SHEET_COPY } from './price-sheet-words'
import { useSheetPdf } from './use-sheet-pdf'

type Props = { company: { id: string; name: string } }

/**
 * The combined sheet (design price-sheet.md §7–§8): every project of the company with a current
 * list, one table each, PDF only. Shown folded; the projects are counted only once it's opened.
 */
export function CombinedSection({ company }: Props) {
  const [open, setOpen] = useState(false)
  const combined = useQuery({ ...combinedSheetQuery(company.id), enabled: open })
  const data = combined.data
  const pdf = useSheetPdf(
    () => client.sales.priceSheet.combinedPdf({ entityId: company.id, projectIds: 'all' }),
    `${company.name} price sheet.pdf`,
    PRICE_SHEET_COPY.combinedTitle(company.name),
  )
  const enough = (data?.projects.length ?? 0) >= 2
  const leftOut = data ? combinedLeftOutLine(data.leftOut) : null

  return (
    <details
      className="group border-t pt-5"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-sm font-heading font-semibold text-[15px] outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {PRICE_SHEET_COPY.combinedTitle(company.name)}
        <span
          aria-hidden
          className="text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        >
          ›
        </span>
      </summary>
      <div className="flex flex-col gap-3 pt-2 text-[13px]" aria-live="polite">
        <p className="text-muted-foreground">{PRICE_SHEET_COPY.combinedExplainer}</p>
        {combined.isError ? (
          <p role="alert">{apiErrorMessage(combined.error)}</p>
        ) : !data ? (
          <p className="text-muted-foreground">{PRICE_SHEET_COPY.combinedLoading}</p>
        ) : (
          <>
            <p className="tabular-nums">
              {data.projects.map((p) => `${p.name} (${p.available} available)`).join(' · ') ||
                PRICE_SHEET_COPY.combinedFew}
            </p>
            {leftOut && <p className="text-muted-foreground">{leftOut}</p>}
            {!enough && data.projects.length > 0 && (
              <p className="text-muted-foreground">{PRICE_SHEET_COPY.combinedFew}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!enough || pdf.busy !== null}
                aria-busy={pdf.busy === 'download' || undefined}
                onClick={pdf.download}
                className="max-md:h-11"
              >
                {pdf.busy === 'download' ? (
                  <LoaderCircleIcon aria-hidden className="animate-spin" />
                ) : (
                  <DownloadIcon aria-hidden />
                )}
                {PRICE_SHEET_COPY.combinedDownload}
              </Button>
              {canShareFiles() && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!enough || pdf.busy !== null}
                  aria-busy={pdf.busy === 'share' || undefined}
                  onClick={pdf.share}
                  className="max-md:h-11"
                >
                  {pdf.busy === 'share' ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <Share2Icon aria-hidden />
                  )}
                  {PRICE_SHEET_COPY.combinedShare}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
