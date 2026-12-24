import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { type BrandingValues, draftOf, parseBranding } from './branding-values'
import { BRANDING_COPY } from './branding-words'
import { BrandingSection } from './section'

type Props = { values: BrandingValues; entityId?: string }

/**
 * The live preview (plan §8): the price sheet's first page and the letter's heading, drawn by the
 * server from the draft (nothing stored), 400 ms after the last change. Each is the server's
 * HTML in a sandboxed iframe with no scripts and no access to this page.
 */
export function PreviewFrame({ values, entityId }: Props) {
  const valid = parseBranding(values).ok
  const now = JSON.stringify(draftOf(values))
  const draft = useDebouncedValue(now, 400)
  // While someone is typing nothing is said: the last good preview stays until they pause.
  const settled = draft === now
  const preview = useQuery({
    ...orpc.branding.preview.queryOptions({
      input: { ...(JSON.parse(draft) as ReturnType<typeof draftOf>), entityId },
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: 60_000,
      retry: 1,
      placeholderData: keepPreviousData,
    }),
    enabled: valid,
  })
  const data = preview.data
  const note = !settled
    ? null
    : !valid
      ? BRANDING_COPY.previewWaiting
      : preview.isError && !preview.isFetching
        ? BRANDING_COPY.previewFailed
        : null

  return (
    <div className="flex flex-col gap-4" aria-busy={preview.isFetching || undefined}>
      <p aria-live="polite" className={cn('text-[13px] text-muted-foreground', !note && 'sr-only')}>
        {note ?? (preview.isFetching ? BRANDING_COPY.previewLoading : '')}
      </p>
      <BrandingSection title={BRANDING_COPY.previewLetter} bodyClassName="p-3">
        <Frame html={data?.letterHeadHtml} title={BRANDING_COPY.previewLetter} height={150} />
      </BrandingSection>
      <BrandingSection title={BRANDING_COPY.previewSheet} bodyClassName="p-3">
        <Frame html={data?.sheetHtml} title={BRANDING_COPY.previewSheet} height={560} />
      </BrandingSection>
    </div>
  )
}

function Frame({ html, title, height }: { html?: string; title: string; height: number }) {
  if (html === undefined) {
    return <Skeleton aria-hidden className="w-full rounded-lg" style={{ height }} />
  }
  return (
    <iframe
      title={`${title} preview`}
      srcDoc={html}
      // No scripts, forms, popups or same-origin access: the HTML is the server's, built from
      // what the person typed.
      sandbox=""
      loading="lazy"
      className="w-full rounded-lg border bg-document"
      style={{ height }}
    />
  )
}
