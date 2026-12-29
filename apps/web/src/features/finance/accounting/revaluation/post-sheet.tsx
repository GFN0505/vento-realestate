import { fxDayText, type RevaluationPreview, type RunSummary } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { CircleAlertIcon, LoaderCircleIcon, ScaleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { rateText } from '../fx/fx-words'
import { entryLines } from './entry-lines'
import { POST_ID } from './revaluation-footer'
import {
  nairaText,
  postButtonText,
  postTitle,
  REVALUATION_COPY,
  totalText,
} from './revaluation-words'
import { type PostRefusal, usePostRevaluation } from './use-post-revaluation'

type Picks = { currency: 'USD' | 'GBP' | 'EUR'; rateId: string }[]

export type PostSheetProps = {
  open: boolean
  /** The page's preview as it is now; the sheet keeps the one it opened on. */
  preview: RevaluationPreview | undefined
  picks: Picks
  onClose: () => void
  /** Posted: the page keeps the run's date (defaults to closing alone). */
  onPosted?: (run: RunSummary) => void
  /** `revaluation_changed`: the page shows the fresh figures and says why. */
  onLookAgain: () => void
}

type Snapshot = { preview: RevaluationPreview; picks: Picks }

/**
 * "Post the revaluation at 31 Oct 2026?" (money moves, so it confirms; ux-writing rule 4). What
 * it shows, and what it posts, is the preview as it was when it opened: a read in the background
 * never changes it. If the figures moved meanwhile the server refuses with
 * `revaluation_changed`, and **Look again** takes the person back to the fresh ones.
 */
export function PostSheet(props: PostSheetProps) {
  const { open, preview, picks, onClose, onLookAgain } = props
  const online = useOnline()
  const [snap, setSnap] = useState<Snapshot | null>(preview ? { preview, picks } : null)
  const [problem, setProblem] = useState<PostRefusal | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setSnap(preview ? { preview, picks } : null)
      setProblem(null)
    }
  } else if (!snap && preview && open) setSnap({ preview, picks })
  // One press, one request: a double click lands before the pending state renders.
  const sending = useRef(false)
  const post = usePostRevaluation({
    onPosted: (run) => {
      props.onPosted?.(run)
      onClose()
    },
    onRefused: setProblem,
  })
  const p = snap?.preview
  const changed = problem?.kind === 'changed'
  // Opened on a date that can't post (a link): its reason, and Post stays off.
  const blocked = p?.blocked ? (p.message ?? null) : null
  const message = problem?.message ?? blocked ?? (online ? null : REVALUATION_COPY.offline)
  const settled = problem?.kind === 'settled' || (!problem && blocked !== null)
  const submit = () => {
    if (!snap || sending.current || post.isPending || changed || settled) return
    sending.current = true
    setProblem(null)
    post.mutate(
      {
        entityId: snap.preview.entityId,
        on: snap.preview.on,
        rates: snap.picks,
        digest: snap.preview.digest,
      },
      {
        onSettled: () => {
          sending.current = false
        },
      },
    )
  }
  return (
    <Sheet open={open && p !== undefined} onOpenChange={(o) => !o && !post.isPending && onClose()}>
      {p && (
        <SheetFrame
          title={postTitle(p.label)}
          description={`${p.companyName} · one entry dated ${fxDayText(p.on)}`}
          lead={<ScaleIcon aria-hidden className="size-5 text-muted-foreground" />}
          // While it posts, the corner close can't close it (money waits), so it looks off too.
          className={cn(
            post.isPending &&
              '[&>button:last-child]:pointer-events-none [&>button:last-child]:opacity-40',
          )}
          onCloseAutoFocus={(event) => {
            // Radix hands focus back after the slide-out; this says where, every time.
            event.preventDefault()
            document.getElementById(POST_ID)?.focus()
          }}
          footer={
            <>
              {message && (
                <Alert variant="destructive" aria-live="polite">
                  <CircleAlertIcon aria-hidden />
                  <AlertDescription>{message}</AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={onClose}
                  disabled={post.isPending}
                  className="max-md:h-11"
                >
                  Cancel
                </Button>
                {changed ? (
                  <Button onClick={onLookAgain} className="max-md:h-11 max-md:flex-1">
                    {REVALUATION_COPY.lookAgain}
                  </Button>
                ) : (
                  <Button
                    onClick={submit}
                    disabled={post.isPending || !online || settled}
                    aria-busy={post.isPending || undefined}
                    className="max-md:h-11 max-md:flex-1"
                  >
                    {post.isPending ? (
                      <LoaderCircleIcon aria-hidden className="animate-spin" />
                    ) : (
                      <ScaleIcon aria-hidden />
                    )}
                    {post.isPending ? REVALUATION_COPY.posting : postButtonText(p.net)}
                  </Button>
                )}
              </div>
            </>
          }
        >
          <PostBody preview={p} />
        </SheetFrame>
      )}
    </Sheet>
  )
}

function PostBody({ preview: p }: { preview: RevaluationPreview }) {
  const lines = entryLines(p)
  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="font-semibold tabular-nums">{totalText(p.net, p.offsetAccount)}</p>
      <section aria-labelledby="post-rates" className="flex flex-col gap-1.5">
        <h3
          id="post-rates"
          className="font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]"
        >
          {REVALUATION_COPY.rates}
        </h3>
        <ul className="flex flex-col gap-1 text-[13px] tabular-nums">
          {p.rates.map((r) => (
            <li key={r.currency}>
              <span className="font-medium">{r.currency}</span>{' '}
              {r.chosen
                ? `${rateText(r.chosen.rate)} · ${r.chosen.label}`
                : REVALUATION_COPY.noRate}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="post-entry" className="flex flex-col gap-1.5">
        <h3
          id="post-entry"
          className="font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]"
        >
          The entry
        </h3>
        <ul aria-label="The entry" className="flex flex-col divide-y rounded-lg border">
          {lines.map((l) => (
            <li
              key={l.key}
              className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] gap-x-2 px-3 py-2 text-[13px]"
            >
              <span className="font-semibold text-muted-foreground">
                {l.side === 'Dr' ? 'Debit' : 'Credit'}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{l.account}</span>
              <span className="text-right tabular-nums">{nairaText(l.amount)}</span>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-[13px] text-muted-foreground">
        A revaluation isn't reversed. To correct one, add the right rate and run this date again:
        only the difference posts.
      </p>
    </div>
  )
}
