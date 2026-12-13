import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// A letter printed with the placeholder terms never reaches the buyer (PR 6 review): create holds
// the email, Email again and Share are refused with `terms_placeholder`; staff can still read it.

describe('letters with the placeholder terms', () => {
  it('are held at create, refused for email and share, and readable by staff', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx, { letterTerms: false })
      const { client, mailer } = w.client(w.grace.user)
      const out = await client.sales.subscriptions.create(
        saleInput({
          unitId: await w.unitId('A-02'),
          contactId: w.adaeze.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      expect(out.letter.emailed).toBe('held')
      expect(mailer.messages).toHaveLength(0)

      const id = out.subscription.id
      const detail = await client.sales.subscriptions.get({ id })
      expect(detail.letters[0]?.placeholderTerms).toBe(true)
      await expect(client.sales.subscriptions.emailLetter({ id })).rejects.toMatchObject({
        data: { reason: 'terms_placeholder' },
      })
      await expect(
        client.sales.subscriptions.letterLink({ id, share: true }),
      ).rejects.toMatchObject({ data: { reason: 'terms_placeholder' } })
      await expect(client.sales.subscriptions.letterLink({ id })).resolves.toMatchObject({
        fileName: 'LO-0001.pdf',
      })
    }))

  it('go to the buyer once the project has terms', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const { client } = w.client(w.grace.user)
      const out = await client.sales.subscriptions.create(
        saleInput({
          unitId: await w.unitId('A-02'),
          contactId: w.adaeze.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
        }),
      )
      if (out.status !== 'created') throw new Error('expected created')
      expect(out.letter.emailed).toBe('sent')
      const detail = await client.sales.subscriptions.get({ id: out.subscription.id })
      expect(detail.letters[0]?.placeholderTerms).toBe(false)
      await expect(
        client.sales.subscriptions.letterLink({ id: out.subscription.id, share: true }),
      ).resolves.toMatchObject({ fileName: 'LO-0001.pdf' })
    }))
})
