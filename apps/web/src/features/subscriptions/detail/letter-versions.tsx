import type { SubscriptionDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon, LoaderCircleIcon, MailIcon, Share2Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { useLetterActions } from './use-letter-actions'

type Letter = SubscriptionDetail['letters'][number]
type Actions = ReturnType<typeof useLetterActions>

const STATUS = {
  issued: { tone: 'emerald', label: 'Issued' },
  superseded: { tone: 'slate', label: 'Superseded' },
  void: { tone: 'rose', label: 'Void' },
} as const

type Props = {
  /** "Letter of offer", "Allocation letter". */
  label: string
  letters: readonly Letter[]
  actions: Actions
  /** **Share** on the current version (phones that can share files). */
  share: boolean
  /** **Email again** on the current version. */
  email: boolean
  buyerName: string
  /** Beside the current version's buttons: its ⋯ menu (Reissue letter). */
  more?: ReactNode
}

/**
 * A letter's versions, newest first, each with **Download PDF**; the current one also **Share**
 * and **Email again** unless it has the placeholder terms. Shared by both kinds of letter.
 */
export function LetterVersions({ label, letters, actions, share, email, buyerName, more }: Props) {
  const sorted = [...letters].sort((a, b) => b.version - a.version)
  const pending = (kind: 'download' | 'share' | 'email', version: number) =>
    actions.busy?.kind === kind && actions.busy.version === version
  const spin = (kind: 'download' | 'share' | 'email', version: number, icon: ReactNode) =>
    pending(kind, version) ? <LoaderCircleIcon aria-hidden className="animate-spin" /> : icon
  return (
    <ul className="flex flex-col divide-y">
      {sorted.map((l) => {
        const current = l.status === 'issued'
        const forBuyer = current && !l.placeholderTerms
        const name = `${l.number} v${l.version}`
        return (
          <li key={l.id} className="flex flex-col gap-2 py-2.5">
            <div className="flex items-start justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold tabular-nums">
                  {label} {name}
                </span>
                <span className="text-muted-foreground text-xs">
                  Issued {formatDate(l.issuedAt)} by {l.issuedByName}
                </span>
              </span>
              <StatusBadge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</StatusBadge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={actions.busy !== null}
                aria-busy={pending('download', l.version) || undefined}
                onClick={() => void actions.download(l.version)}
                aria-label={`Download PDF, ${name}`}
                className="max-md:h-11"
              >
                {spin('download', l.version, <DownloadIcon aria-hidden />)}
                Download PDF
              </Button>
              {forBuyer && share && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={actions.busy !== null}
                  onClick={() => void actions.share(l.version)}
                  className="max-md:h-11"
                >
                  {spin('share', l.version, <Share2Icon aria-hidden />)}
                  Share
                </Button>
              )}
              {forBuyer && email && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={actions.busy !== null}
                  onClick={() => void actions.email(l.version, buyerName)}
                  className="max-md:h-11"
                >
                  {spin('email', l.version, <MailIcon aria-hidden />)}
                  Email again
                </Button>
              )}
              {current && more}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
