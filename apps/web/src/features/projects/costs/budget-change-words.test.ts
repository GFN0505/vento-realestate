import { describe, expect, it } from 'vitest'
import { boqItem } from './boq.fixture'
import {
  addSummary,
  editLine,
  editSummary,
  itemWaitingLine,
  moreLine,
  pendingLine,
  removeSummary,
  staleTotal,
  stripTitle,
  supersedeBody,
} from './budget-change-words'

describe('budget change words (decision 0038)', () => {
  it('counts and lists waiting changes in plain words', () => {
    expect(stripTitle(1)).toBe('1 change waiting for approval')
    expect(stripTitle(2)).toBe('2 changes waiting for approval')
    expect(
      pendingLine({
        kind: 'add',
        description: 'Additional columns, Block C',
        delta: '50000000.00',
      }),
    ).toBe('Add Additional columns, Block C · +₦50,000,000')
    expect(pendingLine({ kind: 'undo', description: 'qs-rev4.csv', delta: '-10900000.00' })).toBe(
      'Undo import of qs-rev4.csv · −₦10,900,000',
    )
    expect(editLine({ line: 'Rate ₦8,600 → ₦9,800', delta: '619200.00' })).toBe(
      'Rate ₦8,600 → ₦9,800 · +₦619,200',
    )
    expect(editLine({ line: null, delta: '-1000.00' })).toBeNull()
    expect(itemWaitingLine({ kind: 'remove', waitingOn: 'Olumide Bankole' })).toBe(
      'Removal waiting for approval by Olumide Bankole',
    )
  })

  it('says what an add, an edit and a removal do to the budget', () => {
    const budget = { now: '3100000000.00', after: '3150000000.00' }
    expect(
      addSummary(
        'Additional columns, Block C',
        'superstructure',
        { quantity: '200.000', unit: 'm³', rate: '250000.00', amount: '50000000.00' },
        budget,
      ),
    ).toEqual({
      title: 'Add Additional columns, Block C',
      lines: [
        'Superstructure · 200 m³ × ₦250,000 = ₦50,000,000',
        'Budget ₦3,100,000,000 → ₦3,150,000,000',
      ],
    })
    expect(
      editSummary(
        boqItem(),
        {
          quantity: '18400.000',
          unit: 'bag',
          rate: '9800.00',
          amount: '180320000.00',
          phase: 'superstructure',
          before: 'superstructure',
        },
        null,
      ).lines,
    ).toEqual(['Rate ₦8,600 → ₦9,800', 'Amount ₦158,240,000 → ₦180,320,000'])
    expect(removeSummary(boqItem(), 'superstructure', null).lines).toEqual([
      '18,400 bag × ₦8,600 = ₦158,240,000 leaves Superstructure',
    ])
  })

  it('shows a new unit beside both quantities, since it waits like one', () => {
    const changed = {
      quantity: '18400.000',
      unit: 'tonne',
      rate: '8600.00',
      amount: '158240000.00',
      phase: 'superstructure' as const,
      before: 'superstructure' as const,
    }
    expect(editSummary(boqItem(), changed, null).lines).toEqual([
      'Quantity 18,400 bag → 18,400 tonne',
      'Amount ₦158,240,000 → ₦158,240,000',
    ])
  })

  it('counts what the BoQ doesn’t list', () => {
    expect(moreLine(12, true)).toBe('and 12 more')
    expect(moreLine(1200, false)).toBe('1,200 more')
  })

  it('says which figures moved while Supersede was open', () => {
    expect(staleTotal('3150000000.00')).toBe(
      "The BoQ changed while this was open. It's now ₦3,150,000,000. Check the new figures, then supersede.",
    )
    expect(staleTotal('3100000000.00', false)).toBe(
      "The BoQ's split between phases changed while this was open. Check the new figures, then supersede.",
    )
  })

  it('tells the owner what superseding replaces', () => {
    expect(supersedeBody(2, '3050000000.00')).toMatch(
      /^The BoQ as it is now becomes version 2 of the original budget, replacing ₦3,050,000,000\./,
    )
  })
})
