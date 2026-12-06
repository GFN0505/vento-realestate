import { describe, expect, it } from 'vitest'
import {
  addBoqItemInput,
  addRateInput,
  boqAddOutput,
  boqPendingChange,
  boqWaiting,
  budgetBaseline,
  createMaterialInput,
  rateRow,
  removeBoqItemInput,
  supersedeBudgetInput,
  updateBoqItemInput,
  withdrawRateInput,
} from './costs-schema'
import { addDays, lagosTodayIso } from './progress'

const ID = '0192f6a0-0000-7000-8000-000000000001'

const messageOf = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message)

const item = {
  projectId: ID,
  phaseId: ID,
  description: 'Cement 42.5R for blockwork',
  unit: 'bag',
  quantity: '18400',
  rate: '8600',
}

describe('BoQ item input', () => {
  it('normalises quantity to 3 decimals and money to 2', () => {
    expect(addBoqItemInput.parse(item)).toMatchObject({ quantity: '18400.000', rate: '8600.00' })
    expect(addBoqItemInput.parse({ ...item, quantity: '007.5' }).quantity).toBe('7.500')
  })

  it('refuses a quantity of 0, too many decimals, and an amount too large to store', () => {
    expect(messageOf(addBoqItemInput.safeParse({ ...item, quantity: '0' }))).toEqual([
      'Enter a quantity above 0',
    ])
    expect(messageOf(addBoqItemInput.safeParse({ ...item, quantity: '1.2345' }))).toEqual([
      'Enter a quantity like 18400 or 12.5',
    ])
    expect(
      messageOf(
        addBoqItemInput.safeParse({ ...item, quantity: '99999999999', rate: '999999999999' }),
      ),
    ).toEqual(['Quantity × rate is too large. Check both.'])
  })

  it('allows a rate of ₦0 (a rate-only item) and blank optional text as null', () => {
    expect(
      addBoqItemInput.parse({ ...item, rate: '0', specification: '  ', itemRef: '' }),
    ).toMatchObject({ rate: '0.00', specification: null, itemRef: null })
  })

  it('refuses unknown fields, so `amount` can never be sent', () => {
    expect(addBoqItemInput.safeParse({ ...item, amount: '1.00' }).success).toBe(false)
    expect(updateBoqItemInput.safeParse({ id: ID, expectedVersion: 1, amount: '1' }).success).toBe(
      false,
    )
  })
})

describe('material and rate inputs', () => {
  it('asks for a name and unit in plain words', () => {
    expect(
      messageOf(createMaterialInput.safeParse({ name: 'C', unit: '', group: 'steel' })),
    ).toEqual(['Enter a material name of at least 2 characters', 'Enter a unit, e.g. bag or tonne'])
  })

  it('refuses a rate of 0 and a date after today, and never takes a source', () => {
    const quote = { materialId: ID, rate: '9800', rateOn: lagosTodayIso() }
    expect(addRateInput.parse(quote)).toMatchObject({ rate: '9800.00' })
    expect(messageOf(addRateInput.safeParse({ ...quote, rate: '0' }))).toEqual([
      'Enter a rate above 0',
    ])
    expect(
      messageOf(addRateInput.safeParse({ ...quote, rateOn: addDays(lagosTodayIso(), 1) })),
    ).toEqual(['Enter a date on or before today.'])
    expect(addRateInput.safeParse({ ...quote, source: 'po' }).success).toBe(false)
    expect(addRateInput.parse({ ...quote, supplierName: '' }).supplierName).toBeNull()
  })

  it('asks why a rate is withdrawn', () => {
    expect(messageOf(withdrawRateInput.safeParse({ id: ID, reason: 'no' }))).toEqual([
      'Say why, e.g. typed 98,000 for 9,800',
    ])
  })
})

describe('budget controls (decision 0038)', () => {
  it('takes a phone-made change id and the approver’s why on BoQ changes', () => {
    expect(
      addBoqItemInput.parse({ ...item, changeId: ID, reason: '  QS added columns  ' }),
    ).toMatchObject({ changeId: ID, reason: 'QS added columns' })
    expect(removeBoqItemInput.parse({ id: ID, expectedVersion: 1 }).reason).toBeUndefined()
    expect(
      messageOf(updateBoqItemInput.safeParse({ id: ID, expectedVersion: 1, reason: '   ' })),
    ).toEqual(['Tell the approver why.'])
  })

  it('asks a superseding owner why, in 10 to 300 characters', () => {
    const input = {
      projectId: ID,
      expectedTotal: '3100000000',
      expectedPhases: [{ phaseId: ID, budget: '3100000000' }],
      reason: 'Bank signed',
    }
    expect(supersedeBudgetInput.parse(input)).toMatchObject({
      expectedTotal: '3100000000.00',
      expectedPhases: [{ phaseId: ID, budget: '3100000000.00' }],
      reason: 'Bank signed',
    })
    const { expectedPhases: _, ...withoutPhases } = input
    expect(supersedeBudgetInput.safeParse(withoutPhases).success).toBe(false)
    expect(messageOf(supersedeBudgetInput.safeParse({ ...input, reason: 'Too short' }))).toEqual([
      "Say why in at least 10 characters, e.g. the QS's revised BoQ was signed",
    ])
    expect(
      messageOf(supersedeBudgetInput.safeParse({ ...input, reason: 'x'.repeat(301) })),
    ).toEqual(['Use 300 characters or fewer'])
    expect(supersedeBudgetInput.safeParse({ ...input, extra: true }).success).toBe(false)
  })

  it('reads a waiting change, the pending strip and the baseline history', () => {
    const waiting = { requestId: ID, waitingOn: 'Olumide Bankole', notice: 'Sent' }
    expect(boqAddOutput.shape.item.safeParse(null).success).toBe(true)
    expect(boqWaiting.parse(waiting)).toEqual(waiting)
    expect(
      boqPendingChange.parse({
        requestId: ID,
        kind: 'add',
        description: 'Additional columns, Block C',
        phaseId: ID,
        itemId: null,
        jobId: null,
        amount: '50000000.00',
        delta: '50000000.00',
        line: null,
        waitingOn: 'Olumide Bankole',
        mine: true,
      }).kind,
    ).toBe('add')
    expect(
      budgetBaseline.parse({
        version: 2,
        trigger: 'superseded',
        total: '3100000000.00',
        reason: 'The bank signed the revised BoQ',
        by: { name: 'Olumide Bankole' },
        at: '2026-12-02T09:00:00.000Z',
      }).version,
    ).toBe(2)
    expect(budgetBaseline.shape.trigger.safeParse('edited').success).toBe(false)
  })
})

describe('rateRow', () => {
  const row = {
    id: '01930000-0000-7000-8000-000000000001',
    rate: '9700.00',
    currency: 'NGN',
    rateOn: '2026-11-26',
    source: 'po',
    supplierName: 'BUA Distributors Ltd',
    vendor: null,
    note: null,
    enteredBy: { name: 'Kunle Ojo' },
    createdAt: '2026-11-26T09:00:00.000Z',
    withdrawn: null,
  }

  it('links a rate to the PO that added it, or to none', () => {
    const purchaseOrder = { id: '01930000-0000-7000-8000-000000000002', reference: 'PO-0007' }
    expect(rateRow.parse({ ...row, purchaseOrder }).purchaseOrder).toEqual(purchaseOrder)
    expect(rateRow.parse({ ...row, purchaseOrder: null }).purchaseOrder).toBeNull()
  })

  it('requires the link field, so a missing join can’t pass silently', () => {
    expect(rateRow.safeParse(row).success).toBe(false)
  })
})
