import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { runAfterCommit } from '@/approvals/after-commit'
import { deliverReceipt } from '@/modules/payments/receipt-delivery'
import { member } from '@/orpc'
import { paystackDepsOf } from './connections'
import { discardPending } from './discard'
import { disconnectPaystack } from './disconnect'
import { processDueEvents } from './money/events'
import { closeUnmatched, leaveUnmatched } from './money/leave'
import { matchPreview } from './money/match-preview'
import { payLinkFor } from './money/pay-links'
import { listUnmatched, unmatchedItem } from './money/read-unmatched'
import { requery } from './money/requery'
import { resolveUnmatched } from './money/resolve'
import { retryEvents } from './money/retry-events'
import { preparePaystack } from './prepare'
import { paystackCompanies } from './read'
import { changeSettlement, requestConnection } from './request'
import { explainSettlement } from './settlements/explain'
import { readSettlements } from './settlements/pull'
import { askForSettlements } from './settlements/read-now'
import { listSettlements } from './settlements/read-settlements'
import { listVirtualAccounts, saleAccountFor } from './virtual-accounts/list'
import { retryVirtualAccounts } from './virtual-accounts/retry'
import { startVirtualAccounts } from './virtual-accounts/runner'

// Paystack (Finance slice 11 plan §4, §6), on the `finance.paystack` feature (the contract's gate
// answers NOT_FOUND without it). Finance view reads the cards; Finance edit tests a key, sends it
// for approval, changes where it settles, disconnects and discards; Sales view reads a sale's own
// account. Testing a key is 10 a minute per member, so Vento Real Estate can't be used to try
// stolen keys. Approvers' emails go after commit. The webhook route is outside oRPC
// (integrations/paystack/webhook.ts).

const view = requirePermission('finance', 'view', 'see Paystack connections')
const edit = requirePermission('finance', 'edit', 'connect Paystack')
const salesView = requirePermission('sales', 'view', "see a buyer's payment account")
// Finance slice 12 (plan §6): Unmatched money in at Finance view; Try again and Check for a
// missed transfer at Finance create; a sale's card link at Sales view. Requery is 6 a minute.
const moneyView = requirePermission('finance', 'view', 'see Unmatched money in')
const moneyCreate = requirePermission('finance', 'create', 'check Paystack payments again')
const payLinkView = requirePermission('sales', 'view', "copy a sale's payment link")
const requeryLimit = userRateLimit('finance.paystack.requery', 6)
const prepareLimit = userRateLimit('finance.paystack.prepare', 10)
const readLimit = userRateLimit('finance.paystack.read', 120)
const writeLimit = userRateLimit('finance.paystack.write', 30)
// Finance slice 13 (plan §6): settlements at Finance view; Mark explained, Read settlements now
// and resolving Unmatched money in at Finance create (no approval, owner).
const settlementsView = requirePermission('finance', 'view', 'see Paystack settlements')
const settlementsCreate = requirePermission('finance', 'create', 'explain Paystack settlements')
const resolve = requirePermission('finance', 'create', 'resolve Unmatched money in')

export const paystackRouter = {
  companies: member.paystack.companies
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) =>
      paystackCompanies(serviceContext(context), input, paystackDepsOf(context.paystack)),
    ),
  prepare: member.paystack.prepare
    .use(edit)
    .use(prepareLimit)
    .handler(({ context, input }) =>
      preparePaystack(serviceContext(context), input, paystackDepsOf(context.paystack)),
    ),
  request: member.paystack.request
    .use(edit)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const { emails, afterCommit, ...out } = await requestConnection(
        serviceContext(context),
        input,
      )
      await runAfterCommit(context, context.organizationId, { emails, afterCommit })
      return out
    }),
  discard: member.paystack.discard
    .use(edit)
    .use(writeLimit)
    .handler(({ context, input }) => discardPending(serviceContext(context), input.pendingId)),
  changeSettlement: member.paystack.changeSettlement
    .use(edit)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const { emails, afterCommit, ...out } = await changeSettlement(serviceContext(context), input)
      await runAfterCommit(context, context.organizationId, { emails, afterCommit })
      return out
    }),
  disconnect: member.paystack.disconnect
    .use(edit)
    .use(writeLimit)
    .handler(({ context, input }) => disconnectPaystack(serviceContext(context), input)),
  virtualAccounts: member.paystack.virtualAccounts
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => listVirtualAccounts(serviceContext(context), input)),
  // Back to pending, then the company's run starts in this process after commit; the sweep
  // carries on otherwise.
  retryVirtualAccounts: member.paystack.retryVirtualAccounts
    .use(edit)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const { queued, entityId } = await retryVirtualAccounts(serviceContext(context), input)
      void startVirtualAccounts(context.db, context.organizationId, entityId, {
        transport: context.paystack,
      })
      return { queued }
    }),
  unmatched: member.paystack.unmatched
    .use(moneyView)
    .use(readLimit)
    .handler(({ context, input }) => listUnmatched(serviceContext(context), input)),
  unmatchedItem: member.paystack.unmatchedItem
    .use(moneyView)
    .use(readLimit)
    .handler(({ context, input }) => unmatchedItem(serviceContext(context), input.id)),
  // The given-up events back to due, then run in this process after commit (the sweep otherwise).
  retryEvents: member.paystack.retryEvents
    .use(moneyCreate)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const { queued, entityId } = await retryEvents(serviceContext(context), input)
      void processDueEvents(
        {
          db: context.db,
          transport: context.paystack,
          liveKeys: paystackDepsOf(context.paystack).liveKeys,
          mailer: context.mailer,
          storage: context.storage,
        },
        { limit: queued, scope: { organizationId: context.organizationId, entityId } },
      ).catch(() => undefined)
      return { queued }
    }),
  // The sale's card payment link (decision 0090): made the first time it's asked for.
  payLink: member.paystack.payLink
    .use(payLinkView)
    .use(readLimit)
    .handler(({ context, input }) =>
      payLinkFor(serviceContext(context), input.subscriptionId, {
        liveKeys: paystackDepsOf(context.paystack).liveKeys,
      }),
    ),
  // Check for a missed transfer: the buyer's stored events first, then Paystack's Requery.
  requery: member.paystack.requery
    .use(moneyCreate)
    .use(requeryLimit)
    .handler(({ context, input }) =>
      requery(
        serviceContext(context),
        {
          transport: context.paystack,
          liveKeys: paystackDepsOf(context.paystack).liveKeys,
          mailer: context.mailer,
          storage: context.storage,
        },
        input,
      ),
    ),
  settlements: member.paystack.settlements
    .use(settlementsView)
    .use(readLimit)
    .handler(({ context, input }) => listSettlements(serviceContext(context), input)),
  explainSettlement: member.paystack.explainSettlement
    .use(settlementsCreate)
    .use(writeLimit)
    .handler(({ context, input }) => explainSettlement(serviceContext(context), input)),
  // The ask is recorded, then Paystack is read after the response; the pull never throws.
  readSettlements: member.paystack.readSettlements
    .use(settlementsCreate)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const liveKeys = paystackDepsOf(context.paystack).liveKeys
      const lineage = await askForSettlements(serviceContext(context), input, { liveKeys })
      const deps = {
        db: context.db,
        transport: context.paystack,
        liveKeys,
        mailer: context.mailer,
        storage: context.storage,
      }
      setImmediate(() => {
        void readSettlements(deps, lineage, { force: true }).catch(() => undefined)
      })
      return { status: 'asked' as const }
    }),
  // Finance slice 13 PR 2 (decision 0093): resolving the queue. The receipt's PDF and email go
  // after the match commits; a mail failure never undoes it.
  matchPreview: member.paystack.matchPreview
    .use(resolve)
    .use(readLimit)
    .handler(({ context, input }) => matchPreview(serviceContext(context), input, lagosTodayIso())),
  resolveUnmatched: member.paystack.resolveUnmatched
    .use(resolve)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const out = await resolveUnmatched(ctx, input, lagosTodayIso())
      // A replay sent nothing new: its first call delivers (or the delivery sweep does).
      if (!out.replayed) {
        await deliverReceipt(ctx, context.mailer, {
          receiptId: out.receiptId,
          held: false,
          emailReceipt: true,
        })
      }
      return { receipt: { id: out.receiptId, number: out.number }, emailTo: out.emailTo }
    }),
  leaveUnmatched: member.paystack.leaveUnmatched
    .use(resolve)
    .use(writeLimit)
    .handler(({ context, input }) => leaveUnmatched(serviceContext(context), input)),
  closeUnmatched: member.paystack.closeUnmatched
    .use(resolve)
    .use(writeLimit)
    .handler(({ context, input }) => closeUnmatched(serviceContext(context), input)),
  saleAccount: member.paystack.saleAccount
    .use(salesView)
    .use(readLimit)
    .handler(({ context, input }) => saleAccountFor(serviceContext(context), input.subscriptionId)),
}
