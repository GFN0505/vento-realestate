import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { createMember, createReadyFile, type TestUser } from '@/test/factories'

// The signed-contract tests' world (slice 6 plan §8): the receipts world (Victoria Gardens Phase
// 2; Grace Umeh in Sales; Funmi Akande, an Admin limited to Parkview) with Adaeze's offered sale
// of A-02, plus a Facility member (Sales view, no Compliance view). Every client shares the
// world's memory bucket, so an upload made here can be attached through the procedures.

export async function contractsWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const sub = await w.offer('A-02', w.adaeze.id)
  const facility = await createMember(tx, w.org, { role: 'facility', name: 'Bola Facility' })
  /** A finished `sales_contract` upload by `user` (Grace by default), not yet attached. */
  const upload = async (user: TestUser = w.grace.user, originalName = 'Adaeze Okonkwo.pdf') =>
    (
      await createReadyFile(tx, w.org, {
        uploadedBy: user,
        storage: w.storage,
        purpose: 'sales_contract',
        originalName,
      })
    ).id
  const contracts = (user: TestUser = w.grace.user) => w.client(user).client.sales.contracts
  /** Uploads a new version as `user` (Grace by default). */
  const add = async (o: { user?: TestUser; signedOn?: string; note?: string; id?: string } = {}) =>
    contracts(o.user).add({
      subscriptionId: o.id ?? sub,
      fileId: await upload(o.user),
      ...(o.signedOn && { signedOn: o.signedOn }),
      ...(o.note && { note: o.note }),
    })
  /** Lapses the offer past the flow guards (test-only; the sweep does it in the app). */
  const lapse = async () => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(
      sql`update subscriptions set status = 'lapsed', lapsed_at = now() where id = ${sub}`,
    )
    await tx.execute(sql`set local session_replication_role = origin`)
  }
  return { ...w, tx, sub, facility, upload, contracts, add, lapse }
}

export type ContractsWorld = Awaited<ReturnType<typeof contractsWorld>>
