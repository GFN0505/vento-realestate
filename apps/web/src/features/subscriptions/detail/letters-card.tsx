import type { SubscriptionDetail } from '@vento/shared'
import { DownloadIcon, LoaderCircleIcon, MailIcon, Share2Icon } from 'lucide-react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { formatDate } from '@/lib/format'
import { canShareFiles } from '@/lib/pdf-share'
import { PlaceholderNote } from './placeholder-note'
import { useLetterActions } from './use-letter-actions'

const STATUS = {
  issued: { tone: 'emerald', label: 'Issued' },
  superseded: { tone: 'slate', label: 'Superseded' },
  void: { tone: 'rose', label: 'Void' },
} as const

/**
 * Letters (board SubscriptionDetail): each version of the letter of offer, newest first, with
 * **Download PDF**, and on the current one **Share** (phones) and **Email again** (Sales create).
 * A letter with the placeholder terms is for staff only: the note says why and how to fix it.
 */
export function LettersCard({ s, onSetTerms }: { s: SubscriptionDetail; onSetTerms: () => void }) {
  const actions = useLetterActions(s.id, `Letter of offer · ${s.unit.number} · ${s.buyer.name}`)
  const share = s.can.shareLetter && canShareFiles()
  const held = s.letters.find((l) => l.status === 'issued')?.placeholderTerms ?? false
  const letters = [...s.letters].sort((a, b) => b.version - a.version)
  const pending = (kind: 'download' | 'share' | 'email', version: number) =>
    actions.busy?.kind === kind && actions.busy.version === version
  return (
    <section aria-labelledby="letters-card" className={CARD}>
      <h2 id="letters-card" className={CARD_TITLE}>
        Letters
      </h2>
      {held && <PlaceholderNote s={s} onSetTerms={onSetTerms} />}
      {letters.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No letter yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {letters.map((l) => {
            const current = l.status === 'issued'
            const label = `${l.number} v${l.version}`
            return (
              <li key={l.id} className="flex flex-col gap-2 py-2.5">
                <div className="flex items-start justify-between gap-2 text-[13px]">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold tabular-nums">Letter of offer {label}</span>
                    <span className="text-muted-foreground text-xs">
                      Issued {formatDate(l.issuedAt)} by {l.issuedByName}
                    </span>
                  </span>
                  <StatusBadge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</StatusBadge>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={actions.busy !== null}
                    aria-busy={pending('download', l.version) || undefined}
                    onClick={() => void actions.download(l.version)}
                    aria-label={`Download PDF, ${label}`}
                    className="max-md:h-11"
                  >
                    {pending('download', l.version) ? (
                      <LoaderCircleIcon aria-hidden className="animate-spin" />
                    ) : (
                      <DownloadIcon aria-hidden />
                    )}
                    Download PDF
                  </Button>
                  {current && share && !l.placeholderTerms && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actions.busy !== null}
                      onClick={() => void actions.share(l.version)}
                      className="max-md:h-11"
                    >
                      {pending('share', l.version) ? (
                        <LoaderCircleIcon aria-hidden className="animate-spin" />
                      ) : (
                        <Share2Icon aria-hidden />
                      )}
                      Share
                    </Button>
                  )}
                  {current && s.can.emailLetter && !l.placeholderTerms && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actions.busy !== null}
                      onClick={() => void actions.email(l.version, s.buyer.name)}
                      className="max-md:h-11"
                    >
                      {pending('email', l.version) ? (
                        <LoaderCircleIcon aria-hidden className="animate-spin" />
                      ) : (
                        <MailIcon aria-hidden />
                      )}
                      Email again
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
