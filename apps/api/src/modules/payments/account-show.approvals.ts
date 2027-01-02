import {
  type ApprovalChange,
  accountTail,
  BANK_ACCOUNT_COMPANY_SUBJECT,
  BANK_ACCOUNT_COPY,
  BANK_ACCOUNT_SHOW_ACTION,
  BANK_ACCOUNT_SUBJECT,
  maskedNumberChange,
  type ShownAccount,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import { StaleError } from '@/approvals/errors'
import {
  type ApprovalPlugin,
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { entities } from '@/db/schema'
import { isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { bankAccountShownEmails } from './account-emails'
import { type ShowPayload, showPayload } from './account-show.payload'
import {
  type AccountWrite,
  auditUpdated,
  closeShownWrite,
  label,
  lastShown,
  loadRow,
  movesFrozen,
  openShownWrite,
  type Selected,
  shown,
  writeAccount,
} from './accounts-rows'

// `finance.bank_account.show` (three ways to get paid B7, decision 0098): a bank account buyers
// would see changes only on the Owner's word. Owner by default, refused with no rule, never the
// asker, the only owner goes ahead (the engine's `sole_owner`). Nothing changes while it waits: a
// new account waits hidden, a shown one keeps its fields. `execute` writes exactly the payload's
// fields on the version the Owner saw, so any edit meanwhile makes it stale.

const stale = (note: string = BANK_ACCOUNT_COPY.stale) =>
  new StaleError('The bank account changed', { note })

/** "Guaranty Trust Bank 0234567891 · Victoria Gardens Dev. Ltd · NGN": the account in full. */
const fullLine = (
  a: Pick<ShownAccount, 'bankName' | 'accountNumber' | 'accountName' | 'currency'>,
) => `${a.bankName} ${a.accountNumber} · ${a.accountName} · ${a.currency}`

const after = (p: ShowPayload): AccountWrite => ({ ...p.after, showOnLetters: true })

/** What the Owner's rows compare with: the shown row, or for one shown again what buyers last saw. */
function comparedWith(p: ShowPayload, row: Selected): (ShownAccount & { at?: Date }) | null {
  if (p.change === 'added') return null
  if (p.change === 'changed') return shown(row, false)
  return lastShown(row)
}

/** Field · Before · After for the Owner: full numbers in the app, the last four by email. */
function changesOf(p: ShowPayload, was: ShownAccount | null): ApprovalChange[] {
  const next = p.after
  const row = (
    field: string,
    b: string | null,
    a: string,
    emailed?: (b: string | null, a: string) => { before: string | null; after: string },
  ): ApprovalChange | null => {
    const moved = b !== null && b !== a
    // A changed account lists only what moved; a new or newly shown one lists it all.
    if (p.change === 'changed' && !moved) return null
    const shownBefore = moved ? b : null
    return {
      field,
      before: shownBefore,
      after: a,
      ...(emailed && { emailed: emailed(shownBefore, a) }),
    }
  }
  const masked = (b: string | null, a: string) =>
    b === null ? { before: null, after: accountTail(a) } : maskedNumberChange(b, a)
  const rows = [
    row('Bank', was?.bankName ?? null, next.bankName),
    row('Account number', was?.accountNumber ?? null, next.accountNumber, masked),
    row('Account name', was?.accountName ?? null, next.accountName),
    row('Currency', was?.currency ?? null, next.currency),
  ].filter((r): r is ApprovalChange => r !== null)
  if (p.change === 'shown' || p.change === 'restored') {
    rows.push({ field: 'On letters', before: 'No', after: 'Yes' })
  }
  return rows
}

/** "The number changed since this account last showed on letters on 3 Jan 2027." (security M1) */
function sinceLastShown(p: ShowPayload, was: (ShownAccount & { at?: Date }) | null): string | null {
  if ((p.change !== 'shown' && p.change !== 'restored') || !was?.at) return null
  const on = formatDate(was.at)
  if (was.accountNumber !== p.after.accountNumber) {
    return `The number changed since this account last showed on letters on ${on}.`
  }
  const moved =
    was.bankName !== p.after.bankName ||
    was.accountName !== p.after.accountName ||
    was.currency !== p.after.currency
  return moved ? `The details changed since this account last showed on letters on ${on}.` : null
}

const TITLES: Record<ShowPayload['change'], string> = {
  added: 'Show a new bank account on letters',
  shown: 'Show a bank account on letters',
  changed: 'Change the bank details buyers see',
  restored: 'Restore a bank account to letters',
}

async function describe(tx: DbOrTx, ctx: ServiceContext, p: ShowPayload) {
  const row = await loadRow(tx, ctx, p.accountId)
  if (row.entityId !== p.entityId) throw notFound()
  const was = comparedWith(p, row)
  const since = sinceLastShown(p, was)
  const actionLabel =
    p.change === 'changed' ? 'Approve new bank details' : 'Approve and show on letters'
  const last4 = `${p.after.bankName} ${accountTail(p.after.accountNumber)} · ${p.after.accountName} · ${p.after.currency}`
  return {
    entityId: row.entityId,
    summary: {
      title: `${TITLES[p.change]} · ${row.entityName}`,
      recordLabel: label(p.change === 'changed' ? row : { ...p.after, kind: 'bank' as const }),
      recordLink: `/finance/bank-accounts?entity=${row.entityId}&account=${row.id}`,
      amount: null,
      changes: changesOf(p, was),
      actionLabel,
      note: [since, 'Letters already sent keep the details they show.'].filter(Boolean).join(' '),
      emailNote: [since, `Once approved, buyers are told to pay into ${last4}.`]
        .filter(Boolean)
        .join(' '),
      payInto: {
        bankName: p.after.bankName,
        accountNumber: p.after.accountNumber,
        accountName: p.after.accountName,
        currency: p.after.currency,
      },
      // Approving asks once, in these words (review U2); a web confirm, not an attestation.
      confirm: {
        title: `Change where buyers pay ${row.entityName}?`,
        body: `Buyers will be told to pay into ${fullLine(p.after)}.`,
        label: actionLabel,
      },
      rejectedNote:
        p.change === 'added' || p.change === 'restored' ? BANK_ACCOUNT_COPY.rejectedNew : null,
    },
  }
}

/** Whoever approved the request's steps (the one deciding now included: same transaction). */
async function approverEmails(
  tx: DbOrTx,
  organizationId: string,
  requestId: string,
): Promise<string[]> {
  const rows = await tx.execute<{ email: string }>(sql`
    select u.email from approval_decisions d join users u on u.id = d.user_id
    where d.organization_id = ${organizationId} and d.request_id = ${requestId}
      and d.decision = 'approve'`)
  return rows.rows.map((r) => r.email)
}

/**
 * The approved change (or the only owner's, at once): the row as the Owner saw it gets exactly
 * the payload's fields, shown on letters. Anything that moved meanwhile makes it stale.
 */
export async function applyShownChange(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ShowPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const before = await loadRow(tx, ctx, p.accountId, true).catch(() => {
    throw stale()
  })
  if (before.kind !== 'bank' || before.entityId !== p.entityId) throw stale()
  if (before.version !== p.version || before.archivedAt !== null) throw stale()
  const next = after(p)
  if (before.inUse && movesFrozen(before, next)) {
    throw stale('Receipts now name this account, so its number, bank and currency stay. Ask again.')
  }
  try {
    // A savepoint: the live-number index refusing mustn't abort the approving transaction. The
    // guard (0141) lets this transaction show the account for the write alone.
    await tx.transaction(async (sp) => {
      await openShownWrite(sp, before.id)
      await writeAccount(sp, ctx.organizationId, before.id, next)
      await closeShownWrite(sp)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw stale('This company already has that account. Ask again.')
    if (isGuardViolation(error, 'collection_accounts_fixed')) throw stale()
    throw error
  }
  // A rolled-back savepoint undoes set_config too; cleared here either way.
  await closeShownWrite(tx)
  await auditUpdated(tx, ctx, before, next, { change: p.change, ...approvalMetadata(meta) })
  const at = { entityId: before.entityId, accountId: before.id }
  const approvers = meta.approvedBy.map((a) => a.name)
  const was = p.change === 'added' ? null : shown(before, false)
  const now: ShownAccount = { ...p.after, showOnLetters: true }
  const again =
    p.change === 'shown' || p.change === 'restored'
      ? { verb: p.change, lastShown: lastShown(before) }
      : undefined
  // Someone else approved: the asker has the decision's email and the approvers know, so only
  // the other owners hear it now shows.
  const emails = meta.approvalRequestId
    ? await bankAccountShownEmails(
        tx,
        ctx,
        at,
        was,
        now,
        {
          kind: 'approved',
          approvedBy: approvers,
          skip: new Set([
            ctx.user.email,
            ...(await approverEmails(tx, ctx.organizationId, meta.approvalRequestId)),
          ]),
        },
        again,
      )
    : await bankAccountShownEmails(tx, ctx, at, was, now, { kind: 'done' }, again)
  const account = label({ ...p.after, kind: 'bank' })
  return {
    notice: {
      changed: `${account} updated`,
      added: `${account} shown on letters`,
      shown: `${account} shown on letters`,
      restored: `${account} restored to letters`,
    }[p.change],
    emails,
    afterCommit: null,
  }
}

export const bankAccountShowPlugin: ApprovalPlugin<ShowPayload> = {
  key: BANK_ACCOUNT_SHOW_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'edit' },
  payload: showPayload,
  subject: (p) => ({ type: BANK_ACCOUNT_SUBJECT, id: p.accountId }),
  describe,
  // The engine already refuses the asker; a sole owner's own is its `sole_owner` case.
  excluded: async () => [],
  execute: applyShownChange,
  // The record's own company (security M4): an account, or for one not added yet its company.
  async appliesTo(tx, ctx, subject) {
    if (subject.type === BANK_ACCOUNT_SUBJECT) {
      const row = await loadRow(tx, ctx, subject.id)
      return { applies: row.kind === 'bank', entityId: row.entityId }
    }
    if (subject.type !== BANK_ACCOUNT_COMPANY_SUBJECT) throw notFound()
    const [company] = await tx
      .select({ id: entities.id })
      .from(entities)
      .where(
        and(
          eq(entities.organizationId, ctx.organizationId),
          eq(entities.id, subject.id),
          isNull(entities.archivedAt),
          entityScope(ctx.member, entities.id),
        ),
      )
    if (!company) throw notFound()
    return { applies: true, entityId: company.id }
  },
}
