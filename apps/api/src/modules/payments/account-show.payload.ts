import { currency, id, SHOWN_CHANGES } from '@vento/shared'
import { z } from 'zod'

/**
 * `finance.bank_account.show`'s stored request (B7): the account, the version the Owner is asked
 * about, and exactly what buyers would be shown. Approving writes these fields and nothing else;
 * any edit meanwhile bumps the version and the request is stale. No secret is in it: the full
 * number is what Finance already sees on the page.
 */
export const showPayload = z.object({
  accountId: id,
  entityId: id,
  version: z.number().int().min(1),
  change: z.enum(SHOWN_CHANGES),
  after: z.object({
    bankCode: z.string().nullable(),
    bankName: z.string(),
    accountName: z.string(),
    accountNumber: z.string(),
    currency,
  }),
})
export type ShowPayload = z.infer<typeof showPayload>
