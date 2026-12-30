import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { runAfterCommit } from '@/approvals/after-commit'
import { member } from '@/orpc'
import { paystackDepsOf } from './connections'
import { discardPending } from './discard'
import { disconnectPaystack } from './disconnect'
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
  saleAccount: member.paystack.saleAccount
    .use(salesView)
    .use(readLimit)
    .handler(({ context, input }) => saleAccountFor(serviceContext(context), input.subscriptionId)),
}
