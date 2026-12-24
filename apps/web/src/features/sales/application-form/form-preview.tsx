import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { FileDownIcon, LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { asPdfFile, downloadFile } from '@/lib/pdf-share'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { SALES_TOAST } from '../sales-toast'
import { type FormValues, parseForm } from './application-form-values'
import { FORM_COPY } from './application-form-words'

const HEIGHT = 720

type Props = {
  /** The draft being edited; null for the saved form (people who can only read it). */
  values: FormValues | null
  entityId: string
  company: string
}

/**
 * What the server draws from: the draft, null while it has problems, or (no draft: read-only)
 * the saved form.
 */
function source(values: FormValues | null) {
  if (!values) return { ok: true as const, draft: undefined }
  const parsed = parseForm(values)
  return parsed.ok ? { ok: true as const, draft: parsed.draft } : { ok: false as const }
}

/**
 * The prospect's page as the draft would draw it (application-form.md §7): the server's HTML in a
 * sandboxed iframe with no scripts and no access to this page, 400 ms after the last change.
 * The PDF button gives the blank paper form with the same draft. Nothing is saved by either.
 * With no draft (people who can only read the form), the page and **Download PDF** show the
 * saved form.
 */
export function FormPreview({ values, entityId, company }: Props) {
  const parsed = source(values)
  const now = parsed.ok ? JSON.stringify(parsed.draft ?? null) : null
  const draft = useDebouncedValue(now, 400)
  const settled = draft === now
  const preview = useQuery({
    ...orpc.sales.applicationForm.preview.queryOptions({
      input: values ? { entityId, draft: JSON.parse(draft ?? 'null') } : { entityId },
      // A draft's page never changes; the saved form does when someone saves it, so it's read
      // again after 30 seconds (and on return to the tab).
      staleTime: values ? Number.POSITIVE_INFINITY : 30_000,
      gcTime: 60_000,
      retry: 1,
      placeholderData: keepPreviousData,
    }),
    enabled: values === null || draft !== null,
  })
  const note = !settled
    ? null
    : !parsed.ok
      ? FORM_COPY.previewWaiting
      : preview.isError && !preview.isFetching
        ? FORM_COPY.previewFailed
        : null
  const html = preview.data?.html

  return (
    <section className="min-w-0 overflow-hidden rounded-[10px] border bg-card">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <h2 className="font-heading font-semibold text-[15px]">{FORM_COPY.preview}</h2>
        <PreviewPdf values={values} entityId={entityId} company={company} />
      </header>
      <div className="flex flex-col gap-3 p-3" aria-busy={preview.isFetching || undefined}>
        <p
          aria-live="polite"
          className={cn('px-1 text-[13px] text-muted-foreground', !note && 'sr-only')}
        >
          {note ?? (preview.isFetching ? FORM_COPY.previewLoading : '')}
        </p>
        {html === undefined ? (
          <Skeleton aria-hidden className="w-full rounded-lg" style={{ height: HEIGHT }} />
        ) : (
          <iframe
            title={FORM_COPY.previewTitle}
            srcDoc={html}
            // No scripts, forms, popups or same-origin access: the HTML is the server's, built
            // from what the person typed. Never inserted into this page.
            sandbox=""
            loading="lazy"
            className="w-full rounded-lg border bg-document"
            style={{ height: HEIGHT }}
          />
        )}
      </div>
    </section>
  )
}

/** The paper form with the draft on it, drawn now and saved; nothing is stored. */
function PreviewPdf({ values, entityId, company }: Props) {
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  const parsed = source(values)
  async function run() {
    if (busy || !parsed.ok) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    setBusy(true)
    try {
      const blob = await client.sales.applicationForm.pdf({ entityId, draft: parsed.draft })
      const file = asPdfFile(blob, `${company} application form.pdf`)
      downloadFile(file, file.name)
      toast.success(FORM_COPY.pdfSaved, SALES_TOAST)
    } catch (error) {
      toast.error(apiErrorMessage(error), SALES_TOAST)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy || !online || !parsed.ok}
      aria-busy={busy || undefined}
      onClick={() => void run()}
      className="max-md:h-11"
    >
      {busy ? (
        <LoaderCircleIcon aria-hidden className="animate-spin" />
      ) : (
        <FileDownIcon aria-hidden />
      )}
      {FORM_COPY.previewPdf}
    </Button>
  )
}
