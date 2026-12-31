import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { runAfterCommit } from '@/approvals/after-commit'
import { member } from '@/orpc'
import { paystackDepsOf } from './connections'
import { discardPending } from './discard'
import { disconnectPaystack } from './disconnect'
import { processDueEvents } from './money/events'
import { payLinkFor } from './money/pay-links'
import { listUnmatched, unmatchedItem } from './money/read-unmatched'
import { requery } from './money/requery'
import { retryEvents } from './money/retry-events'
import { preparePaystack } from './prepare'
import { paystackCompanies } from './read'
import { changeSettlement, requestConnection } from './request'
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
  saleAccount: member.paystack.saleAccount
    .use(salesView)
    .use(readLimit)
    .handler(({ context, input }) => saleAccountFor(serviceContext(context), input.subscriptionId)),
}
