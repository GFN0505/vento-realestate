import { useQuery } from '@tanstack/react-query'
import {
  type AccountWaiting,
  type ApprovalChange,
  BANK_ACCOUNT_COMPANY_SUBJECT,
  BANK_ACCOUNT_COPY,
  BANK_ACCOUNT_SHOW_ACTION,
  BANK_ACCOUNT_SUBJECT,
  type CollectionAccountRow,
  type ShownAccount,
  type ShownChange,
  waitingForWords,
} from '@vento/shared'
import { LandmarkIcon, ShieldIcon } from 'lucide-react'
import { ChangesTable } from '@/features/approvals/changes-table'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import type { AccountActions } from './use-account-actions'

// Three ways to get paid B7 (decision 0098): the bank account sheet's approval parts. A change
// buyers would see waits for the Owner; the sheet says so before saving, the account says it
// waits, and nothing buyers see moves until it's approved.

/** "Guaranty Trust Bank 0234567891 · Victoria Gardens Dev. Ltd · NGN". */
export function accountLine(
  a: Pick<ShownAccount, 'bankName' | 'accountNumber' | 'accountName' | 'currency'>,
) {
  return `${a.bankName} ${a.accountNumber} · ${a.accountName} · ${a.currency}`
}

/** Who approves this account's change, asked only once the change is one buyers would see. */
export function useShowPreview(
  account: Pick<CollectionAccountRow, 'id'> | null,
  entityId: string,
  change: ShownChange | null,
) {
  const subject = account
    ? { type: BANK_ACCOUNT_SUBJECT, id: account.id }
    : { type: BANK_ACCOUNT_COMPANY_SUBJECT, id: entityId }
  const query = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: { actionKey: BANK_ACCOUNT_SHOW_ACTION, subject, entityId },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: change !== null && entityId !== '',
  })
  const data = change !== null ? query.data : undefined
  const needed = data?.needed === true ? data : null
  return {
    /** The answer is still on its way: Save waits, since it decides what Save does. */
    loading: change !== null && entityId !== '' && query.isPending,
    /** "Needs approval by Owner." (the only owner saves at once, so no chain). */
    chain: needed && !needed.blocked && !needed.proceedsWithoutApprover ? needed.chain : null,
    blocked: needed?.blocked ?? null,
  }
}

/** Above Save: what happens when this is saved (B7). */
export function NeedsOwnerNote({
  chain,
  blocked,
}: {
  chain: string | null
  blocked: string | null
}) {
  if (blocked) {
    return (
      <p role="status" className="text-pretty text-[13px] text-status-rose-fg">
        {blocked}
      </p>
    )
  }
  if (!chain) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3 py-2.5"
    >
      <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
      <p className="text-[13px] leading-snug">
        <span className="font-semibold text-status-amber-fg">{BANK_ACCOUNT_COPY.needsOwner}</span>
        <br />
        <span className="text-muted-foreground text-xs">{BANK_ACCOUNT_COPY.needsOwnerDetail}</span>
      </p>
    </div>
  )
}

/** The sheet's banner while a change waits: what buyers would see, and **Cancel request**. */
export function AccountWaitingBanner({ waiting }: { waiting: AccountWaiting }) {
  const access = useEffectiveAccess()
  return (
    <WaitingForApproval
      // "… waiting for approval by the Owner", as the row's "Waiting for the Owner" (review nit).
      pending={{
        ...waiting,
        waitingFor: waitingForWords(waiting.waitingFor).replace(/^Waiting for /, ''),
      }}
      what={
        waiting.change === 'changed'
          ? 'New bank details'
          : waiting.change === 'restored'
            ? 'Restoring to letters'
            : 'Showing on letters'
      }
      note={`${accountLine(waiting.proposed)}\n${BANK_ACCOUNT_COPY.keepsCurrent}`}
      canOpen={waiting.isOwn || access.approvals === true}
      actionKey={BANK_ACCOUNT_SHOW_ACTION}
      landmark={false}
    />
  )
}

const TITLES: Record<ShownChange, string> = {
  added: 'Show a new bank account on letters',
  shown: 'Show this bank account on letters',
  changed: 'Change the bank details buyers see',
  restored: 'Restore this bank account to letters',
}

/** Field · Before · After of what buyers would see: what moved, or all four for a new one. */
export function shownRows(
  change: ShownChange,
  before:
    | (Pick<ShownAccount, 'bankName' | 'accountName' | 'currency'> & {
        accountNumber: string | null
      })
    | null,
  after: ShownAccount,
): ApprovalChange[] {
  const compare = change === 'changed' ? before : null
  const row = (field: string, b: string | null | undefined, a: string): ApprovalChange | null => {
    const moved = b !== null && b !== undefined && b !== a
    if (compare && !moved) return null
    return { field, before: moved ? b : null, after: a }
  }
  return [
    row('Bank', compare?.bankName, after.bankName),
    row('Account number', compare?.accountNumber, after.accountNumber),
    row('Account name', compare?.accountName, after.accountName),
    row('Currency', compare?.currency, after.currency),
  ].filter((r): r is ApprovalChange => r !== null)
}

/** The Send for approval sheet's summary: what buyers would see change, and that they wait. */
export function ShowSummary({
  change,
  before,
  after,
  companyName,
}: {
  change: ShownChange
  before: CollectionAccountRow | null
  after: ShownAccount
  companyName: string
}) {
  return (
    <span className="flex flex-col gap-2">
      <span className="font-semibold">
        {TITLES[change]} · {companyName}
      </span>
      <ChangesTable changes={shownRows(change, before, after)} />
      <span className="text-muted-foreground text-xs">
        Buyers keep paying into the current account until the Owner approves.
      </span>
    </span>
  )
}

/**
 * Restoring an account that was shown on letters (B7, answer 3): Why?, sent to the Owner. Opened
 * by the ⋯ Restore or the archive toast's Undo when the server asks for a reason.
 */
export function RestoreAskSheet({
  actions,
}: {
  actions: Pick<AccountActions, 'ask' | 'sendAsk' | 'keepReason' | 'closeAsk'>
}) {
  const ask = actions.ask
  const chain = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: {
        actionKey: BANK_ACCOUNT_SHOW_ACTION,
        subject: { type: BANK_ACCOUNT_SUBJECT, id: ask?.account.id ?? '' },
      },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: ask !== null,
  }).data
  const needed = chain?.needed === true ? chain : null
  const account = ask?.account
  return (
    <SendForApprovalSheet
      open={ask !== null}
      onOpenChange={(o) => !o && actions.closeAsk()}
      lead={<LandmarkIcon aria-hidden className="size-5 text-muted-foreground" />}
      summary={
        account && (
          <span className="flex flex-col gap-2">
            <span className="font-semibold">
              {TITLES.restored} · {account.entityName}
            </span>
            <span className="tabular-nums">
              {accountLine({ ...account, accountNumber: account.accountNumber ?? '' })}
            </span>
            <span className="text-muted-foreground text-xs">
              It's restored off letters until the Owner approves.
            </span>
          </span>
        )
      }
      chain={needed && !needed.blocked ? needed.chain : null}
      blocked={needed?.blocked ?? null}
      pending={ask?.pending ?? false}
      error={ask?.error ?? null}
      initialReason={ask?.reason ?? ''}
      onReasonChange={actions.keepReason}
      onSend={actions.sendAsk}
      onCloseAutoFocus={(event) => {
        const row =
          account && document.querySelector<HTMLElement>(`[data-account-menu="${account.id}"]`)
        if (row) {
          event.preventDefault()
          row.focus()
        }
      }}
    />
  )
}
