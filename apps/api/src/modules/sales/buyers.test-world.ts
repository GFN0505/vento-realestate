import { newBuyerInput, type saveKycInput } from '@vento/shared'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { createMemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createKycFile,
  createMember,
  createOrganization,
  type TestOrg,
  type TestUser,
} from '@/test/factories'

// The buyer and KYC tests' shared world (Sales slice 2 plan §11): Olumide (owner), Grace (sales
// manager: adds buyers and captures KYC), Ngozi (land & legal: verifies), Kunle (project manager:
// Compliance view only) and a viewer. Files live in one memory bucket.

export async function buyersWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
  const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const viewer = await createMember(tx, org, { role: 'viewer', name: 'Tobi Adams' })
  const storage = createMemoryStorage()
  const ctx = (user: TestUser) => contextFor(tx, user, org, storage)
  return { org, grace, ngozi, kunle, viewer, storage, ctx }
}

export type BuyersWorld = Awaited<ReturnType<typeof buyersWorld>>

/** Ifeoma Nnaji in London, as the Add buyer sheet sends her, with any field changed. */
export function newBuyer(overrides: Partial<z.input<typeof newBuyerInput>> = {}) {
  return newBuyerInput.parse({
    kind: 'individual',
    name: 'Ifeoma Nnaji',
    phone: '+447700900123',
    email: 'ifeoma.nnaji@example.com',
    country: 'GB',
    city: 'London',
    ...overrides,
  })
}

/** A KYC document `user` uploaded (in the bucket's incoming/), ready for a KYC save. */
export async function kycUpload(
  tx: DbOrTx,
  w: Pick<BuyersWorld, 'org' | 'storage'>,
  user: TestUser,
) {
  return createKycFile(tx, w.org, { uploadedBy: user, storage: w.storage })
}

/** A complete passport KYC for a person, as the KYC sheet sends it. */
export function completeKyc(
  contactId: string,
  expectedVersion: number,
  idScanFileId: string,
  overrides: Partial<z.input<typeof saveKycInput>> = {},
): z.input<typeof saveKycInput> {
  return {
    contactId,
    expectedVersion,
    idType: 'passport',
    idIssuingCountry: 'NG',
    idNumber: 'B04774921',
    idExpiresOn: '2030-03-03',
    idScanFileId,
    address: '14 Admiralty Way, Lekki, Lagos',
    occupation: 'Engineer',
    sourceOfFunds: 'employment',
    pep: false,
    ...overrides,
  }
}

export type { TestOrg }
