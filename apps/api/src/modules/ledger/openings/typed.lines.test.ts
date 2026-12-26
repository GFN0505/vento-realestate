import { setOpeningLineInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { type BooksWorld, booksWorld } from './books-start.test-world'
import { getOpenings, setOpeningLine } from './draft'

// The shared line check (openings/typed.ts), as opening balances meet it: a bank parent with
// bank accounts under it takes no line (its bank accounts do), and only the due-from and due-to
// related companies accounts name another company.

const set = (w: BooksWorld, version: number, line: Record<string, unknown>) =>
  setOpeningLine(w.tunde.ctx, setOpeningLineInput.parse({ entityId: w.victoria.id, version, line }))

describe('opening balances: the line check', { timeout: 60_000 }, () => {
  it('refuses the bank parents, naming the account, and takes the bank account itself', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      await expect(
        set(w, v, { accountId: await w.code('1100'), side: 'debit', amount: '100' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'bank_parent' },
        message: 'Pick the bank account itself, not 1100 Bank: NGN accounts.',
      })
      await w.gbpAccount()
      await expect(
        set(w, v, { accountId: await w.code('1150'), side: 'debit', amount: '100' }),
      ).rejects.toMatchObject({
        data: { reason: 'bank_parent' },
        message: 'Pick the bank account itself, not 1150 Bank: foreign.',
      })
      const saved = await set(w, v, {
        accountId: await w.wemaChild(),
        side: 'debit',
        amount: '100',
      })
      expect(saved.typed).toHaveLength(1)
    }))

  it('refuses another company on an account that doesn’t take one', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const other = await createEntity(tx, w.org, { name: 'Lekki Towers Ltd' })
      const v = (await getOpenings(w.tunde.ctx, w.victoria.id)).version
      const line = { side: 'debit', amount: '100', counterpartyEntityId: other.id }
      await expect(set(w, v, { ...line, accountId: await w.code('1240') })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'counterparty_not_taken' },
      })
      const saved = await set(w, v, { ...line, accountId: await w.code('1710') })
      expect(saved.typed).toMatchObject([{ counterpartyEntityId: other.id }])
    }))
})
