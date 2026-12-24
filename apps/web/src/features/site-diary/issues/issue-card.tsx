import { useQueryClient } from '@tanstack/react-query'
import type { IssueStatus, IssueType } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckIcon, RotateCcwIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { reopenIssue, resolveIssue } from './issue-changes'
import { ISSUE_COPY, issueBadgeText, issueTone, resolvedText } from './issue-words'

export type IssueFacts = {
  id: string
  type: IssueType
  description: string
  status: IssueStatus
  raisedBy: { name: string }
  raisedAt: string
  resolvedBy: { name: string } | null
  resolvedAt: string | null
}

type Props = {
  issue: IssueFacts
  /** projects.edit, the project writable and the viewer online. */
  canChange: boolean
  /** Its photo, when it has a visible one. */
  photo?: ReactNode
}

/**
 * An issue raised in a diary entry: its type in words and colour, what's wrong, who raised it,
 * and **Resolve** (with Undo) or, once resolved, who resolved it and **Reopen**. The issue's own
 * sheet puts the action in its footer instead (`canChange` false there).
 */
export function IssueCard({ issue, canChange, photo }: Props) {
  const resolved = resolvedText(issue)
  return (
    <section
      aria-label="Issue"
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={issueTone(issue.type, issue.status)}>
          {issueBadgeText(issue.type, issue.status)}
        </StatusBadge>
        <span className="text-muted-foreground text-xs">
          Raised by {issue.raisedBy.name}, {formatDate(issue.raisedAt)}
        </span>
      </div>
      <p className="whitespace-pre-line text-sm leading-relaxed">{issue.description}</p>
      {photo}
      {resolved && <p className="text-muted-foreground text-xs">{resolved}</p>}
      {canChange && (
        <div>
          <IssueAction issue={issue} />
        </div>
      )}
    </section>
  )
}

type ActionProps = {
  issue: Pick<IssueFacts, 'id' | 'status'>
  /** Waiting for what it depends on (the entry), or offline. */
  disabled?: boolean
  /** The issue sheet's footer: the one primary button, Reopen included, full width on phones. */
  primary?: boolean
}

/** **Resolve** (with Undo) or **Reopen**, pending while the server answers. */
export function IssueAction({ issue, disabled = false, primary = false }: ActionProps) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const open = issue.status === 'open'
  const act = () => {
    setPending(true)
    void (open ? resolveIssue : reopenIssue)(queryClient, issue.id).finally(() => setPending(false))
  }
  return (
    <Button
      size={primary ? 'default' : 'sm'}
      variant={open || primary ? 'default' : 'outline'}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onClick={act}
      className={primary ? 'max-md:h-11 max-md:w-full' : 'max-md:h-11'}
    >
      {open ? <CircleCheckIcon aria-hidden /> : <RotateCcwIcon aria-hidden />}
      {open ? ISSUE_COPY.resolve : ISSUE_COPY.reopen}
    </Button>
  )
}
