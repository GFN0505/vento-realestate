import type { DbOrTx } from '@/db/client'
import { createMemoryStorage, type MemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createEntity,
  createMaterial,
  createMember,
  createOrganization,
  createProject,
  createReadyFile,
  createRegistration,
  createVendor,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import type { ProjectsClient } from './projects.test-world'

// The vendors tests' shared world (plan §12): Victoria Gardens Phase 2 and Parkview Residences
// under their companies, Kunle (project manager), Funmi (an admin limited to Parkview), Halima
// (a project manager limited to Victoria Gardens Phase 2), Aisha (Finance), a viewer, Cement
// 42.5R in the library and BUA Distributors Ltd with a COREN registration. Dates are passed in.

/** A fixed Lagos day for registration states: nothing here reads the clock. */
export const TODAY = '2026-12-02'

export async function vendorsWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const vg = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  await createProject(tx, org, {
    entityId: parkview.id,
    name: 'Parkview Residences',
    status: 'in_construction',
  })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const funmi = await createMember(tx, org, {
    role: 'admin',
    name: 'Funmi Akande',
    entityIds: [parkview.id],
  })
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg.id],
  })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const viewer = await createMember(tx, org, { role: 'viewer', name: 'Tobi Adams' })
  const cement = await createMaterial(tx, org)
  const bua = await createVendor(tx, org, { rcNumber: 'RC 1234567', tin: '12345678-0001' })
  const coren = await createRegistration(tx, org, bua, { expiresOn: '2027-06-30' })
  // One bucket for every caller, so an upload made for one is there when they attach it.
  const storage = createMemoryStorage()
  const as = (user: TestUser): ProjectsClient => clientAs(tx, user, { storage }).client
  return {
    tx,
    org,
    vg,
    kunle,
    funmi,
    halima,
    aisha,
    viewer,
    cement,
    bua,
    coren,
    storage,
    as,
    ctxOf: (user: TestUser) => contextFor(tx, user, org, storage),
    client: as(kunle.user),
  }
}

export type VendorsWorld = Awaited<ReturnType<typeof vendorsWorld>>

/** The caller's finished certificate upload, in `storage` and ready to attach. */
export async function certificateUpload(
  tx: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  user: TestUser,
  storage: MemoryStorage,
) {
  return createReadyFile(tx, org, { uploadedBy: user, purpose: 'vendor_certificate', storage })
}

/** Every vendor procedure that takes an id, aimed at one vendor and registration. */
export function vendorCalls(ids: {
  vendor: string
  registration: string
  material: string
  /** A certificate upload the caller owns (for addRegistration). */
  file: string
}): [string, (c: ProjectsClient) => Promise<unknown>][] {
  return [
    ['vendors.get', (c) => c.projects.vendors.get({ id: ids.vendor })],
    [
      'vendors.update',
      (c) => c.projects.vendors.update({ id: ids.vendor, expectedVersion: 1, name: 'Taken Ltd' }),
    ],
    ['vendors.archive', (c) => c.projects.vendors.archive({ id: ids.vendor })],
    ['vendors.restore', (c) => c.projects.vendors.restore({ id: ids.vendor })],
    [
      'vendors.addRegistration',
      (c) =>
        c.projects.vendors.addRegistration({
          vendorId: ids.vendor,
          body: 'corbon',
          number: 'CB-0001',
          expiresOn: '2027-12-31',
          certificateFileId: ids.file,
        }),
    ],
    [
      'vendors.removeRegistration',
      (c) => c.projects.vendors.removeRegistration({ id: ids.registration, reason: 'Wrong file' }),
    ],
    [
      'vendors.certificateLink',
      (c) =>
        c.projects.vendors.certificateLink({
          registrationId: ids.registration,
          disposition: 'inline',
        }),
    ],
    [
      'rates.add (vendor)',
      (c) =>
        c.projects.rates.add({
          materialId: ids.material,
          rate: '9800',
          rateOn: '2026-11-30',
          vendorId: ids.vendor,
        }),
    ],
  ]
}
