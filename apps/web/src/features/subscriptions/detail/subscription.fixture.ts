import type { SubscriptionDetail } from '@vento/shared'

const id = (tail: string) => `01900000-0000-7000-8000-${tail.padStart(12, '0')}`

type Patch = Omit<Partial<SubscriptionDetail>, 'allocation' | 'can' | 'money'> & {
  allocation?: Partial<SubscriptionDetail['allocation']>
  can?: Partial<SubscriptionDetail['can']>
  money?: Partial<SubscriptionDetail['money']>
}

/**
 * Adaeze Okonkwo's SUB-0142 on A-14 as the API gives it (slice 6 seed): active, 52% paid
 * (₦46,450,000.00 of ₦89,250,000.00), KYC verified, ready for allocation, her letter of offer v1.
 */
export function subscriptionFixture(patch: Patch = {}): SubscriptionDetail {
  const { allocation, can, money, ...rest } = patch
  return {
    id: id('a1'),
    number: 'SUB-0142',
    status: 'active',
    buyer: { id: id('b1'), name: 'Adaeze Okonkwo', emailMasked: 'a•••@example.com' },
    unit: { id: id('c1'), number: 'A-14' },
    project: { id: id('d1'), name: 'Victoria Gardens Phase 2' },
    entityId: id('e1'),
    currency: 'NGN',
    contractPrice: '85000000.00',
    contractPriceNgn: '85000000.00',
    percentPaid: 52,
    overdue: false,
    subscribedOn: '2026-12-01',
    offerValidUntil: '2026-12-08',
    imported: false,
    allocated: false,
    entityName: 'Victoria Gardens Dev. Ltd',
    unitTypeName: '3-bed terrace',
    salesAgentName: 'Grace Umeh',
    importedOn: null,
    lines: {
      priceListName: 'Phase 2 prices',
      listPrice: '85000000.00',
      discountAmount: '0.00',
      discountPercentEntered: null,
      discountReason: null,
      discountNote: null,
      discountBasis: 'none',
      planName: '12 months',
      planChangePercent: '0.00',
      planChangeAmount: '0.00',
      contractPriceNgn: '85000000.00',
      contractPrice: '85000000.00',
      fx: null,
    },
    charges: [
      { name: 'Legal fee', amount: '4250000.00', amountNgn: '4250000.00', due: 'with_deposit' },
    ],
    plan: { depositAmount: '29750000.00', months: 12, firstInstalmentOn: '2027-01-14' },
    offer: { validUntil: '2026-12-08', firstUntil: '2026-12-08', extension: null },
    activatedAt: '2026-12-02T10:00:00.000Z',
    lapsedAt: null,
    checklist: { depositReceived: true, kycVerified: true, kycNeed: null },
    money: {
      subscriptionId: id('a1'),
      currency: 'NGN',
      contractTotal: '89250000.00',
      received: '46450000.00',
      balance: '42800000.00',
      credit: '0.00',
      held: '0.00',
      percentPaid: 52,
      clearedPercentPaid: 52,
      depositAmount: '29750000.00',
      depositReceived: '29750000.00',
      depositPaid: true,
      nextDue: { dueOn: '2027-01-14', amount: '2479200.00' },
      overdue: null,
      fullyPaid: false,
      refund: null,
      ...money,
    },
    schedule: [],
    letters: [
      {
        id: id('f1'),
        kind: 'letter_of_offer',
        number: 'LO-0142',
        version: 1,
        status: 'issued',
        issuedAt: '2026-12-01T09:00:00.000Z',
        issuedByName: 'Grace Umeh',
        voidedAt: null,
        placeholderTerms: false,
      },
    ],
    allocationLetters: [],
    allocation: {
      state: 'ready',
      reason: null,
      reasonText: null,
      percentPaid: 52,
      clearedPercentPaid: 52,
      thresholdPercent: 50,
      allocatedOn: null,
      allocatedByName: null,
      source: null,
      letterId: null,
      allocatedAtPercent: null,
      reissueReasonText: null,
      ...allocation,
    },
    contract: null,
    contractOnFile: null,
    reservations: [],
    ending: null,
    pendingEnd: null,
    pendingReschedule: null,
    rescheduled: null,
    version: 4,
    can: {
      extendOffer: false,
      shareLetter: true,
      emailLetter: true,
      shareAllocationLetter: false,
      emailAllocationLetter: false,
      allocate: true,
      reissueAllocation: false,
      uploadContract: true,
      seeContract: true,
      removeContract: false,
      seeRemovedContracts: false,
      cancel: false,
      markDefaulted: false,
      reschedule: false,
      ...can,
    },
    warnings: [],
    ...rest,
  }
}

/** The same sale allocated by letter AL-0031 v1, issued by Grace on 15 Dec 2026. */
export function allocatedFixture(patch: Patch = {}): SubscriptionDetail {
  return subscriptionFixture({
    allocated: true,
    allocationLetters: [
      {
        id: id('f2'),
        kind: 'allocation_letter',
        number: 'AL-0031',
        version: 1,
        status: 'issued',
        issuedAt: '2026-12-15T09:00:00.000Z',
        issuedByName: 'Grace Umeh',
        voidedAt: null,
        placeholderTerms: false,
      },
    ],
    ...patch,
    allocation: {
      state: 'allocated',
      allocatedOn: '2026-12-15',
      allocatedByName: 'Grace Umeh',
      source: 'letter',
      letterId: id('f2'),
      allocatedAtPercent: 52,
      ...patch.allocation,
    },
    can: {
      allocate: false,
      shareAllocationLetter: true,
      emailAllocationLetter: true,
      reissueAllocation: true,
      ...patch.can,
    },
  })
}
