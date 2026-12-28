import { lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY as SALE_DAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember, createOrganization, createUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { addRateRow } from './fx.test-world'

// Who may do what with rates (Finance slice 7 plan §6): each Accounting action on its own, the
// two-step rule above view, and Record receipt's lookup, which is Finance create.

const T = { timeout: 120_000 }
const TODAY = lagosTodayIso()
const P = { page: 1, pageSize: 25 }

const outcome = (call: Promise<unknown>) =>
  call.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string } }) => `${e.code}:${e.data?.reason ?? ''}`,
  )

async function custom(tx: DbOrTx, actions: ('view' | 'create' | 'edit')[]) {
  const org = await createOrganization(tx)
  const role = await createCustomRole(tx, org, {
    name: 'Rates clerk',
    permissions: { accounting: actions },
  })
  const member = await createMember(tx, org, { role: 'finance', roleId: role.id })
  const rates = clientAs(tx, member.user).client.accounting.fx.rates
  const id = await addRateRow(tx, org, { date: TODAY, rate: '1960' })
  const add = () =>
    rates.add({ currency: 'USD', date: TODAY, rate: '1400', source: 'cbn_official' })
  const correct = () => rates.correct({ id, version: 1, rate: '1961' })
  return { rates, add, correct }
}

describe('each Accounting action is its own', T, () => {
  it('view reads, and neither adds nor corrects', () =>
    withRollback(async (tx) => {
      const w = await custom(tx, ['view'])
      expect(await outcome(w.rates.list(P))).toBe('ok')
      expect(await outcome(w.add())).toBe('FORBIDDEN:permission')
      expect(await outcome(w.correct())).toBe('FORBIDDEN:permission')
    }))

  it('create adds but never corrects', () =>
    withRollback(async (tx) => {
      const w = await custom(tx, ['view', 'create'])
      expect(await outcome(w.add())).toBe('ok')
      expect(await outcome(w.correct())).toBe('FORBIDDEN:permission')
    }))

  it('edit corrects but never adds', () =>
    withRollback(async (tx) => {
      const w = await custom(tx, ['view', 'edit'])
      expect(await outcome(w.correct())).toBe('ok')
      expect(await outcome(w.add())).toBe('FORBIDDEN:permission')
    }))
})

describe('two-step', T, () => {
  it('is needed to add, correct, remove, withdraw and post', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const user = await createUser(tx, { twoFactorEnabled: false })
      await createMember(tx, org, { role: 'finance', user })
      const id = await addRateRow(tx, org, { date: TODAY, rate: '1960' })
      const fx = clientAs(tx, user).client.accounting.fx
      const calls = [
        fx.rates.add({ currency: 'USD', date: TODAY, rate: '1400', source: 'cbn_official' }),
        fx.rates.correct({ id, version: 1, rate: '1961' }),
        fx.rates.remove({ id, version: 1 }),
        fx.rates.withdraw({ id, version: 1, reason: 'Wrong' }),
        fx.revaluation.post({ entityId: id, on: '2026-12-31', digest: '1:a' }),
      ]
      for (const call of calls) {
        expect(await outcome(call)).toBe('FORBIDDEN:two_step_setup_required')
      }
    }))
})

describe('Record receipt’s rate lookup', T, () => {
  it.each(['sales', 'viewer', 'land_legal', 'facility'] as const)(
    'refuses %s, who cannot record receipts',
    (role) =>
      withRollback(async (tx) => {
        const w = await receiptsWorld(tx)
        const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
        const member = await createMember(tx, w.org, { role })
        const receipts = clientAs(tx, member.user).client.finance.receipts
        expect(await outcome(receipts.rate({ subscriptionId: sub, on: SALE_DAY }))).toBe(
          'FORBIDDEN:permission',
        )
      }),
  )

  it('needs no Accounting permission: Finance create is enough', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960' })
      const role = await createCustomRole(tx, w.org, {
        name: 'Cashier',
        permissions: { finance: ['view', 'create'] },
      })
      const member = await createMember(tx, w.org, { role: 'finance', roleId: role.id })
      const receipts = clientAs(tx, member.user).client.finance.receipts
      const out = await receipts.rate({ subscriptionId: sub, on: SALE_DAY })
      expect(out.cbn?.rate).toBe('1960.000000')
    }))

  it('stops at 120 a minute', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const receipts = clientAs(tx, w.tunde.user, { rateLimit: true }).client.finance.receipts
      const call = () => receipts.rate({ subscriptionId: sub, on: SALE_DAY })
      for (let i = 0; i < 120; i++) await call()
      expect(await outcome(call())).toBe('TOO_MANY_REQUESTS:')
    }))
})
