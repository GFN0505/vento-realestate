import type { RegisterCountsOutput, RegisterImportJob, RegisterRow } from '@vento/shared'
import { vi } from 'vitest'
import type { RegisterFixes } from './use-register-fixes'

/** The row's buyer: Chidi Eze, matched by phone. */
export const BUYER: NonNullable<RegisterRow['buyer']> = {
  name: 'Chidi Eze',
  phone: '+447911123456',
  email: null,
  country: 'GB',
  match: { name: 'Chidi Eze', via: 'phone' },
  matchSetAside: false,
}

/** A sold row as the preview shows it: Chidi Eze matched by phone, ₦85m with ₦40m paid. */
export function rowFixture(overrides: Partial<RegisterRow> = {}): RegisterRow {
  return {
    rowNumber: 4,
    status: 'ready',
    sold: true,
    unit: {
      number: 'A-01',
      existing: false,
      typeName: 'Terrace 4-bed',
      newType: false,
      blockName: 'Block A',
      sizeSqm: '220',
    },
    buyer: BUYER,
    sale: {
      contractPrice: '85000000.00',
      currency: 'NGN',
      subscribedOn: '2025-03-15',
      planName: '24 months',
      depositAmount: '25500000.00',
      months: 24,
    },
    opening: { amount: '40000000.00', currency: 'NGN', asAt: '2026-11-30' },
    problems: [],
    version: 1,
    ...overrides,
  }
}

export function countsFixture(overrides: Partial<RegisterCountsOutput> = {}): RegisterCountsOutput {
  return {
    ready: 11,
    needsFix: 0,
    skipped: 1,
    units: { new: 11, existing: 0 },
    sales: 8,
    allocated: 0,
    buyers: { new: 6, matched: 1 },
    paid: [{ currency: 'NGN', amount: '320000000.00' }],
    blockedRows: 0,
    groups: [],
    received: 12,
    rowCount: 12,
    ...overrides,
  }
}

export function jobFixture(overrides: Partial<RegisterImportJob> = {}): RegisterImportJob {
  return {
    id: '0193b3a4-6c1e-7d2f-9a8b-123456789abc',
    fileName: 'parkview-register.xlsx',
    status: 'imported',
    createdBy: { name: 'Olumide Bankole' },
    createdAt: '2026-12-14T09:00:00.000Z',
    importedAt: '2026-12-14T09:04:00.000Z',
    undoneAt: null,
    undoUntil: '2026-12-21T09:04:00.000Z',
    summary: {
      units: { new: 11, existing: 0 },
      sales: 8,
      allocated: 0,
      buyers: { new: 6, matched: 1 },
      kycNotCollected: 6,
      paid: [{ currency: 'NGN', amount: '320000000.00' }],
      typesCreated: 2,
      noLandLinked: false,
    },
    canUndo: true,
    ...overrides,
  }
}

/** A stand-in for useRegisterFixes: every fix goes through. */
export function fixesFixture(): RegisterFixes {
  return {
    fixRow: vi.fn(async () => true),
    fixGroup: vi.fn(async () => true),
    settle: vi.fn(),
    kept: new Set(),
    pending: new Set(),
    problem: null,
  }
}
