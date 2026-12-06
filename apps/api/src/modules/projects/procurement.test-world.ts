import { randomUUID } from 'node:crypto'
import {
  type createPoInput,
  lagosTodayIso,
  type ReceiveGoodsOutput,
  receiveGoodsInput,
} from '@vento/shared'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { createMemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createApprovalRule,
  createBoqItem,
  createEntity,
  createMaterial,
  createMember,
  createOrganization,
  createPhotoFiles,
  createProject,
  createRate,
  createRegistration,
  createVendor,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { receiveGoods } from './goods.service'
import type { ProjectsClient } from './projects.test-world'

// The requests and POs tests' shared world (plan §12): Victoria Gardens Phase 2 (Victoria
// Gardens Dev. Ltd) and Parkview Residences (Parkview SPV) in construction; Olumide (owner), Kunle
// (project manager), Funmi (an admin limited to Parkview), Halima (a project manager limited to
// Victoria Gardens Phase 2), Aisha (Finance), a viewer; Cement 42.5R at ₦9,800 in the library;
// Victoria Gardens' BoQ with 18,400 bags of cement in substructure at ₦8,600; and BUA
// Distributors Ltd (VAT registered, TIN, COREN valid). Dates are passed in: TODAY is fixed.

/** A fixed Lagos day: nothing here reads the clock for request and PO dates. */
export const TODAY = '2026-12-02'
export const DELIVER_BY = '2026-12-05'

export async function procurementWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const vg = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  const pv = await createProject(tx, org, {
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
  await createRate(tx, org, cement, { rate: '9800.00', rateOn: '2026-11-20' })
  const cementItem = await createBoqItem(tx, org, vg, {
    phase: 'substructure',
    description: 'Cement 42.5R',
    quantity: '18400',
    rate: '8600',
    materialId: cement.id,
  })
  const bua = await createVendor(tx, org, { rcNumber: 'RC 1234567', tin: '12345678-0001' })
  await createRegistration(tx, org, bua, { expiresOn: '2099-06-30' })
  const storage = createMemoryStorage()
  const as = (user: TestUser): ProjectsClient => clientAs(tx, user, { storage }).client
  return {
    tx,
    org,
    victoria,
    parkview,
    vg,
    pv,
    olumide: { user: org.owner },
    kunle,
    funmi,
    halima,
    aisha,
    viewer,
    cement,
    cementItem,
    bua,
    storage,
    as,
    ctxOf: (user: TestUser) => contextFor(tx, user, org, storage),
  }
}

export type ProcurementWorld = Awaited<ReturnType<typeof procurementWorld>>

type CreatePo = z.output<typeof createPoInput>

/** 2,000 bags (or `quantity`) of the BoQ's cement at ₦9,800 for BUA: ₦19,600,000 + VAT ₦1,470,000. */
export function cementPo(
  w: ProcurementWorld,
  overrides: Partial<CreatePo> & { quantity?: string } = {},
): CreatePo {
  const { quantity = '2000', ...rest } = overrides
  return {
    projectId: w.vg.id,
    vendorId: w.bua.id,
    deliverBy: DELIVER_BY,
    lines: [
      {
        boqItemId: w.cementItem.id,
        phaseId: w.vg.phaseOf('substructure').id,
        kind: 'goods',
        description: 'Cement 42.5R',
        unit: 'bag',
        quantity,
        rate: '9800',
      },
    ],
    ...rest,
  }
}

/** The plan's default PO rules: over ₦5m Finance; over ₦20m Finance then Owner. */
export async function defaultPoRules(tx: DbOrTx, org: TestOrg): Promise<void> {
  await createApprovalRule(tx, org, {
    actionKey: 'projects.po.approve',
    minAmount: '5000000.00',
    steps: [['finance']],
  })
  await createApprovalRule(tx, org, {
    actionKey: 'projects.po.approve',
    minAmount: '20000000.00',
    steps: [['finance'], ['owner']],
  })
}

type ReceiveLine = z.input<typeof receiveGoodsInput>['lines'][number]

/** An hour after the PO was approved: "now" for receipts, never the Lagos wall clock. */
export function afterApproval(po: { approvedAt: Date | null }, days = 0): Date {
  if (!po.approvedAt) throw new Error('The PO is not approved')
  return new Date(po.approvedAt.getTime() + 3_600_000 + days * 86_400_000)
}

/**
 * Goods received on `po` through the real service as `user` (default Kunle): every line in full
 * unless `lines` says otherwise, one delivery-note photo uploaded by `user`, received on the Lagos
 * day of `now` (default an hour after approval). The receive path tester-written factories can
 * build on.
 */
export async function receive(
  w: ProcurementWorld,
  po: { id: string; approvedAt: Date | null; lines: readonly { id: string; quantity: string }[] },
  options: {
    user?: TestUser
    lines?: ReceiveLine[]
    now?: Date
    /** When the phone saved it (default `now`). */
    savedAt?: Date
    receivedOn?: string
    queued?: boolean
    clientId?: string
    photos?: { fileId: string; thumbFileId: string }[]
  } = {},
): Promise<ReceiveGoodsOutput> {
  const user = options.user ?? w.kunle.user
  const now = options.now ?? afterApproval(po)
  const photos = options.photos ?? [
    await createPhotoFiles(w.tx, w.org, {
      uploadedBy: user,
      storage: w.storage,
      purpose: 'delivery_note',
    }),
  ]
  const ctx = await w.ctxOf(user)
  const input = receiveGoodsInput.parse({
    clientId: options.clientId ?? randomUUID(),
    expectedUserId: user.id,
    purchaseOrderId: po.id,
    receivedOn: options.receivedOn ?? lagosTodayIso(now),
    savedOnDeviceAt: (options.savedAt ?? now).toISOString(),
    queued: options.queued ?? false,
    signedForBy: user.name,
    lines: options.lines ?? po.lines.map((l) => ({ poLineId: l.id, accepted: l.quantity })),
    photos,
  })
  return receiveGoods(ctx, input, now)
}
