import { describe, expect, it } from 'vitest'
import { FILE_PURPOSES, fileProblem, isUploadable, MIB } from '../files/purposes'
import { allocateInput, reissueAllocationInput } from './allocation-schema'
import { type AllocationReasonFacts, allocationReason } from './allocation-words'
import { ALLOCATION_NOT_READY_REASONS, allocationRef } from './catalog'
import { allocationLetterSnapshot } from './letters-schema'
import { updateSalesSettingsInput } from './schema'

// Sales slice 6 (plan §8, shared): the refusal copy for every reason, the allocation letter's
// snapshot, the threshold setting and the two new file purposes.

const ID = '01900000-0000-7000-8000-0000000000a1'

describe('allocationReason', () => {
  it.each<[AllocationReasonFacts, string]>([
    [{ reason: 'not_sold' }, 'Only sold units can be allocated.'],
    [{ reason: 'allocated', unitNumber: 'A-14' }, 'A-14 is already allocated.'],
    [
      { reason: 'below_threshold', clearedPercentPaid: 38, thresholdPercent: 50, held: false },
      '38% paid · allocation from 50%',
    ],
    [
      { reason: 'below_threshold', clearedPercentPaid: 30, thresholdPercent: 50, held: true },
      '30% cleared · allocation from 50%',
    ],
    [
      { reason: 'terms_placeholder', projectName: 'Parkview Residences' },
      "Set Parkview Residences' letter terms first. Allocation letters go to buyers.",
    ],
    [
      { reason: 'held_cash', held: '6000000.00', currency: 'NGN' },
      '₦6,000,000.00 is held for AML review. It counts once cleared.',
    ],
    [
      {
        reason: 'kyc',
        need: 'not_verified',
        buyerName: 'Adaeze Okonkwo',
        callName: 'Adaeze',
        idExpiresOn: null,
      },
      "Verify Adaeze Okonkwo's KYC first.",
    ],
    [
      {
        reason: 'kyc',
        need: 'id_expired',
        buyerName: 'Chidi Eze',
        callName: 'Chidi',
        idExpiresOn: '2026-03-03',
      },
      "Chidi's ID expired on 3 Mar 2026. Add the new one.",
    ],
    [
      {
        reason: 'kyc',
        need: 'id_expired',
        buyerName: 'Chidi Eze',
        callName: 'Chidi',
        idExpiresOn: null,
      },
      "Chidi's ID has expired. Add the new one.",
    ],
    [
      {
        reason: 'kyc',
        need: 'source_of_funds',
        buyerName: 'Chidi Eze',
        callName: 'Chidi',
        idExpiresOn: null,
      },
      "Add Chidi's source of funds first.",
    ],
    [
      { reason: 'overdue', amount: '12600000.00', currency: 'NGN', since: '2026-10-01' },
      "₦12,600,000.00 overdue since 1 Oct 2026. Allocation waits until it's paid.",
    ],
    [
      {
        reason: 'blocked',
        encumbranceType: 'caveat',
        parcelName: 'Plot 22',
        projectName: 'Abuja Heights',
      },
      'Caveat on Plot 22 blocks allocation on Abuja Heights. Ask Land & legal.',
    ],
    [
      {
        reason: 'blocked',
        encumbranceType: 'court_order',
        parcelName: null,
        projectName: 'Abuja Heights',
      },
      'A court order on its land blocks allocation on Abuja Heights. Ask Land & legal.',
    ],
    [
      { reason: 'terms_placeholder', projectName: 'Victoria Gardens Phase 2' },
      "Set Victoria Gardens Phase 2's letter terms first. Allocation letters go to buyers.",
    ],
    [
      { reason: 'closed', name: 'Victoria Gardens Phase 2' },
      'Victoria Gardens Phase 2 is archived, so nothing is allocated on it.',
    ],
  ])('words %o', (facts, words) => {
    expect(allocationReason(facts)).toBe(words)
  })

  it('has copy for every reason, in the order they are checked', () => {
    expect(ALLOCATION_NOT_READY_REASONS).toEqual([
      'not_sold',
      'allocated',
      'below_threshold',
      'held_cash',
      'kyc',
      'overdue',
      'blocked',
      'terms_placeholder',
      'closed',
    ])
  })

  it('prints a GBP amount in pounds', () => {
    expect(allocationReason({ reason: 'held_cash', held: '2450.00', currency: 'GBP' })).toBe(
      '£2,450.00 is held for AML review. It counts once cleared.',
    )
  })
})

describe('allocation numbers and inputs', () => {
  it('numbers an allocation letter AL-0031', () => {
    expect(allocationRef(31)).toBe('AL-0031')
    expect(allocationRef(12345)).toBe('AL-12345')
  })

  it('asks for a reason to reissue', () => {
    expect(allocateInput.safeParse({ id: ID, expectedVersion: 3, emailLetter: true }).success).toBe(
      true,
    )
    const noWhy = reissueAllocationInput.safeParse({
      id: ID,
      expectedVersion: 3,
      reason: ' ',
      emailLetter: false,
    })
    expect(noWhy.success).toBe(false)
  })
})

describe('allocationLetterSnapshot', () => {
  const head = {
    version: 1,
    number: 'AL-0001',
    letterVersion: 1,
    subscriptionNumber: 'SUB-0001',
    issuedOn: '2026-12-15',
    issuedByName: 'Grace Umeh',
    brand: {
      primary: '#121A3F',
      onPrimary: '#FFFFFF',
      accent: '#2F6FED',
      logoFileId: null,
      tagline: null,
      contact: null,
    },
    company: { name: 'Co Ltd', rcNumber: null, tin: null, organizationName: 'Co' },
    buyer: { name: 'Adaeze Okonkwo', address: null },
    unit: { number: 'A-14', typeName: '3-bed', sizeSqm: '180.00', block: null },
    project: { name: 'Victoria Gardens Phase 2', location: 'Lekki, Lagos' },
    titleStage: null,
    terms: { body: 'Terms.', isPlaceholder: false },
  }
  const money = {
    currency: 'NGN',
    contractPrice: '85000000.00',
    contractPriceNgn: '85000000.00',
    fx: null,
    contractTotal: '89250000.00',
    received: '46450000.00',
    percentPaid: 52,
    cleared: '46450000.00',
    clearedPercentPaid: 52,
    held: '0.00',
    balance: '42800000.00',
    nextDue: { dueOn: '2027-01-14', amount: '2479200.00' },
    asAt: '2026-12-15',
  }

  it('reads one with its money', () => {
    expect(allocationLetterSnapshot.safeParse({ ...head, money }).success).toBe(true)
  })

  it('refuses money without its cleared figures', () => {
    const { cleared: _c, clearedPercentPaid: _p, ...old } = money
    expect(allocationLetterSnapshot.safeParse({ ...head, money: old }).success).toBe(false)
  })

  it('refuses one without money', () => {
    expect(allocationLetterSnapshot.safeParse(head).success).toBe(false)
  })
})

describe('allocation threshold setting', () => {
  const save = (allocationThresholdPercent: number) =>
    updateSalesSettingsInput.safeParse({
      expectedVersion: 1,
      discountLimitPercent: '5',
      allocationThresholdPercent,
    })

  it.each([1, 50, 100])('accepts %d', (n) => {
    expect(save(n).success).toBe(true)
  })

  it.each([0, 101, 50.5])('refuses %d with the copy', (n) => {
    const out = save(n)
    expect(out.success).toBe(false)
    expect(out.error?.issues[0]?.message).toBe('Enter a whole number from 1 to 100')
  })
})

describe('allocation file purposes', () => {
  it('takes a signed contract as one PDF up to 25 MB, from Sales edit', () => {
    expect(FILE_PURPOSES.sales_contract).toMatchObject({
      feature: 'sales',
      module: 'sales',
      action: 'edit',
      maxBytes: 25 * MIB,
      kinds: ['pdf'],
    })
    const pdf = { name: 'contract.pdf', size: 3 * MIB, type: 'application/pdf' }
    expect(fileProblem('sales_contract', pdf)).toBeNull()
    expect(fileProblem('sales_contract', { ...pdf, name: 'scan.jpg', type: 'image/jpeg' })).toEqual(
      { reason: 'file_type', message: 'Upload the signed contract as one PDF, up to 25 MB.' },
    )
    expect(fileProblem('sales_contract', { ...pdf, size: 26 * MIB })).toMatchObject({
      reason: 'file_too_large',
    })
  })

  it('never takes an allocation letter as an upload', () => {
    expect(isUploadable('allocation_letter_pdf')).toBe(false)
    expect(isUploadable('sales_contract')).toBe(true)
  })
})
