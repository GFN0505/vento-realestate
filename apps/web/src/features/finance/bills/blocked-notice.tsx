import { Link } from '@tanstack/react-router'
import { BILLS_COPY } from './bills-words'

/** Approval rules are the owner's (rules-page): nobody else is told to edit them. */
export function BlockedNotice({
  id,
  blocked,
  owner,
}: {
  id: string
  blocked: string
  owner: boolean
}) {
  if (!owner) {
    return (
      <p id={id} className="text-pretty text-[13px] text-muted-foreground">
        {blocked}
      </p>
    )
  }
  // The engine's words end "Ask an owner ...": an owner is told what to do instead.
  const lead = blocked.replace(/\s*Ask an owner.*$/, '')
  return (
    <p id={id} className="text-pretty text-[13px] text-muted-foreground">
      {lead}{' '}
      <Link
        to="/settings/approval-rules"
        className="font-semibold text-link underline-offset-4 hover:underline"
      >
        {lead.startsWith('Nobody else') ? BILLS_COPY.addApprover : BILLS_COPY.addRule}
      </Link>
    </p>
  )
}
