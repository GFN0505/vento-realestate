import { buildSchedule, scheduleInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// `sales.schedules.preview` (plan §5): the shared function on the server, for tests and clients
// without it. Same rows, totals, errors and digest as the browser; nothing read or written.

const adaeze = {
  contractPrice: '85000000',
  currency: 'NGN' as const,
  depositMinPercent: '30',
  maxMonths: 24,
  deposit: { by: 'percent' as const, percent: '30' },
  months: 24,
  depositDueOn: '2026-12-14',
  charges: [{ label: 'Legal fee', amount: '4250000', due: 'with_deposit' as const }],
}

describe('sales.schedules.preview', () => {
  it('gives the golden thread’s schedule exactly as the shared function does', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
      const result = await clientAs(tx, grace.user).client.sales.schedules.preview(adaeze)
      expect(result).toEqual(buildSchedule(scheduleInput.parse(adaeze)))
      expect(result.totals).toMatchObject({
        total: '89250000.00',
        regularInstalment: '2479167.00',
        lastInstalment: '2479159.00',
      })
    }))

  it('answers a field error instead of throwing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      const result = await client.sales.schedules.preview({
        ...adaeze,
        deposit: { by: 'amount', amount: '20000000' },
      })
      expect(result.errors).toEqual([
        { field: 'deposit', message: 'Deposit must be at least 30% (₦25,500,000.00).' },
      ])
    }))

  it('needs Sales view and the sales feature', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const accountant = await createMember(tx, org, { role: 'finance' })
      const { client } = clientAs(tx, accountant.user)
      // Finance has Sales view by default; turning sales off hides the procedure from everyone.
      await expect(client.sales.schedules.preview(adaeze)).resolves.toBeTruthy()
      await setOverride(tx, org, { kind: 'release', key: 'sales', enabled: false })
      await expect(client.sales.schedules.preview(adaeze)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('sales.schedules.preview limits', () => {
  it(
    'allows 120 previews a minute per person, then asks them to wait',
    () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const { client } = clientAs(tx, org.owner, { rateLimit: true })
        for (let i = 0; i < 120; i++) await client.sales.schedules.preview(adaeze)
        await expect(client.sales.schedules.preview(adaeze)).rejects.toMatchObject({
          code: 'TOO_MANY_REQUESTS',
        })
      }),
    60_000,
  )

  it('refuses a deposit date 10 years out as a field error, never a server error', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      await expect(
        client.sales.schedules.preview({ ...adaeze, depositDueOn: '9999-12-31' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})
