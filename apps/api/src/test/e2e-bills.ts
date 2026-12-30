import { createHash, randomUUID } from 'node:crypto'
import { addDays, type BillInput, billInput, sendBillInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { Db } from '@/db/client'

/*
 * The bills e2e world (Finance slice 8), on top of the `procurement` fixture, through the real
 * services. Dates follow Lagos today:
 *  - Victoria Gardens Dev. Ltd's books start at the month-end two months back (opening balances
 *    typed, sent and approved; catch-up run) and are locked through last month's end.
 *  - PO "billing": 2,000 bags at ₦9,800, received in two deliveries (1,200 and 800), unbilled.
 *  - Bills: approved on the received PO (due in 3 days), approved overdue account line, draft on
 *    the partly received PO (50 of 150 bags, no invoice attached), waiting project cost (Lagos
 *    Roofing), waiting from a small business (Bayo), void draft and a came-back (rejected) one.
 *  - Openings hold ₦3,000,000 on 2110 as anyone can type it (no vendor). African Steel Mills also
 *    has ₦450,000 on 2110 against its name, written directly: the app has no screen that does.
 *  - A person vendor (Ade Okafor, no tax ID) and Bayo marked as a small business.
 * Victoria Gardens has two NGN bank accounts (Wema ··6789, Access ··4321), both empty in the
 * books. Parkview's books are not started.
 */

export type BillsWorldInput = {
  organizationId: string
  organizationName: string
  companies: Record<'victoria' | 'parkview' | 'lekki', { id: string; name: string }>
  projectId: string
  officer: { id: string; name: string; email: string }
  aisha: { id: string; name: string; email: string }
  owner: { id: string; name: string; email: string }
  halima: ServiceContext
  kunle: ServiceContext
  boq: { id: string; phaseId: string; description: string; unit: string }
  buaId: string
  receivedPoId: string
  partlyPoId: string
  today: string
  /** False leaves last month open (the Taxes world pays bills in it). Default: locked. */
  lockLastMonth?: boolean
}

const monthEndBefore = (day: string) => addDays(`${day.slice(0, 8)}01`, -1)

export async function billsWorld(db: Db, input: BillsWorldInput) {
  const { organizationId: org, today } = input
  const { env } = await import('@/env')
  const { createStorage, incomingKey } = await import('@/storage')
  const storage = createStorage(env)
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { samplePdf } = await import('@/db/sample-files')
  const { files, contacts, ledgerAccounts, projectPhases } = await import('@/db/schema')
  const f = await import('./factories')
  const { syncSystemRoles } = await import('@/access/system-roles')

  const ctxOf = (grace: BillsWorldInput['aisha']) =>
    seedContextOf(db, { organizationId: org, grace, storage })
  const officer = await ctxOf(input.officer)
  const aisha = await ctxOf(input.aisha)
  const owner = await ctxOf(input.owner)
  const victoria = input.companies.victoria

  // The books: the chart, then opening balances through the real draft, send and approval.
  // Two NGN accounts to pay bills from (slice 9), before the chart so each gets its cash account.
  const { bankAccount } = await import('@/modules/ledger/ledger.test-world')
  const owned = { id: org, owner: input.owner } as Parameters<typeof bankAccount>[1]
  await bankAccount(db, owned, victoria.id)
  await bankAccount(db, owned, victoria.id, { bankName: 'Access Bank', number: '0987654321' })
  const { seedLedger } = await import('@/db/seed-ledger')
  await seedLedger(db, { organizationId: org, owner: input.owner })
  const startOn = monthEndBefore(monthEndBefore(today))
  const lockedThrough = monthEndBefore(today)
  const { getBooks, updateBooks } = await import('@/modules/ledger/books-settings')
  const { getOpenings, setOpeningLine } = await import('@/modules/ledger/openings/draft')
  const { sendOpenings } = await import('@/modules/ledger/openings/send')
  const { setOpeningLineInput } = await import('@vento/shared')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  const account = async (code: string) => {
    const [a] = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.organizationId, org), eq(ledgerAccounts.code, code)))
    if (!a) throw new Error(`No account ${code}`)
    return a.id
  }
  const books = await getBooks(aisha, victoria.id)
  await updateBooks(aisha, {
    entityId: victoria.id,
    version: books.version,
    ledgerStartOn: startOn,
  })
  let round = await getOpenings(aisha, victoria.id)
  for (const [code, side, amount] of [
    ['1240', 'debit', '13000000.00'],
    ['2110', 'credit', '3000000.00'],
    ['3010', 'credit', '10000000.00'],
  ] as const) {
    round = await setOpeningLine(
      aisha,
      setOpeningLineInput.parse({
        entityId: victoria.id,
        version: round.version,
        line: { accountId: await account(code), side, amount },
      }),
    )
  }
  const sent = await sendOpenings(aisha, {
    entityId: victoria.id,
    version: round.version,
    note: 'From the trial balance at the start date',
  })
  const openingRequest = sent.round.sent?.requestId
  if (!openingRequest) throw new Error('The opening balances were not sent')
  await decide(owner, { requestId: openingRequest, decision: 'approve' }, approvalPlugins())
  const { runCatchUp } = await import('@/modules/ledger/catch-up/run')
  const caught = await runCatchUp(db, org, victoria.id)
  if (caught.outcome === 'stopped') throw new Error('The catch-up stopped')

  // The PO the New bill specs bill: 2,000 bags, two deliveries.
  const { createPo, sendPo } = await import('@/modules/projects/po.service')
  const { createPoInput, receiveGoodsInput } = await import('@vento/shared')
  const { receiveGoods } = await import('@/modules/projects/goods.service')
  const { deliveryNotePhoto } = await import('@/db/seed-receiving')
  const draftPo = await createPo(
    input.kunle,
    createPoInput.parse({
      projectId: input.projectId,
      vendorId: input.buaId,
      deliverBy: today,
      lines: [
        {
          boqItemId: input.boq.id,
          phaseId: input.boq.phaseId,
          kind: 'goods',
          description: input.boq.description,
          unit: input.boq.unit,
          quantity: '2000',
          rate: '9800',
        },
      ],
    }),
    today,
  )
  const issued = await sendPo(
    input.kunle,
    { id: draftPo.id, expectedVersion: draftPo.version, reason: 'For the Block A raft' },
    today,
  )
  const { approvalRequests } = await import('@/db/schema')
  const pending = async (subjectId: string) => {
    const [r] = await db
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, org),
          eq(approvalRequests.subjectId, subjectId),
          eq(approvalRequests.status, 'pending'),
        ),
      )
    if (!r) throw new Error('No pending request')
    return r.id
  }
  // Over ₦20m: Finance, then an owner.
  if (issued.po.status !== 'approved') {
    for (const who of [aisha, owner]) {
      await decide(
        who,
        { requestId: await pending(draftPo.id), decision: 'approve' },
        approvalPlugins(),
      )
    }
  }
  const grns: string[] = []
  for (const accepted of ['1200', '800']) {
    const now = new Date()
    const got = await receiveGoods(
      input.halima,
      receiveGoodsInput.parse({
        clientId: randomUUID(),
        expectedUserId: input.halima.user.id,
        purchaseOrderId: draftPo.id,
        receivedOn: today,
        savedOnDeviceAt: now.toISOString(),
        queued: false,
        signedForBy: input.halima.user.name,
        lines: [{ poLineId: draftPo.lines[0]?.id ?? '', accepted }],
        photos: [await deliveryNotePhoto(db, input.halima)],
      }),
      now,
    )
    grns.push(got.receipt.reference)
  }
  await runCatchUp(db, org, victoria.id)

  const { lockBooksForTest } = await import('./lock-books')
  if (input.lockLastMonth !== false) {
    await db.transaction((tx) =>
      lockBooksForTest(tx, { id: org, owner: input.owner }, victoria.id, lockedThrough),
    )
  }

  // Vendors the bills need beyond the seeded six.
  const orgRef = {
    id: org,
    name: input.organizationName,
    roleIds: await syncSystemRoles(db, org),
    owner: input.owner as never,
    ownerMemberId: '',
  } as Parameters<typeof f.createVendor>[1]
  await f.createVendor(db, orgRef, {
    name: 'Ade Okafor',
    kind: 'individual',
    roles: ['contractor'],
    trades: ['finishing'] as never,
    vatRegistered: false,
  })
  const vendorId = async (name: string) => {
    const [v] = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.organizationId, org), eq(contacts.name, name)))
    if (!v) throw new Error(`No vendor ${name}`)
    return v.id
  }
  const vendors = {
    bua: input.buaId,
    roofing: await vendorId('Lagos Roofing Co.'),
    bayo: await vendorId('Bayo Finishes Ltd'),
    steel: await vendorId('African Steel Mills'),
    lekkiSupplies: await vendorId('Lekki Building Supplies'),
    piling: await vendorId('Ikeja Piling Services'),
    ade: await vendorId('Ade Okafor'),
  }
  const { readVendorTax, updateVendorTax } = await import('@/modules/finance/bills/vendor-tax')
  const { updateVendorTaxInput } = await import('@vento/shared')
  const bayo = await readVendorTax(aisha, vendors.bayo, today)
  await updateVendorTax(
    aisha,
    updateVendorTaxInput.parse({
      vendorId: vendors.bayo,
      version: bayo.version,
      resident: true,
      state: 'Lagos',
      smallBusiness: true,
      smallCompanyDeclaredOn: today,
      taxId: { action: 'keep' },
    }),
    today,
  )

  // African Steel's old invoice on 2110, against its name (no screen can write this).
  const { writeEntry, dr, cr } = await import('@/modules/ledger/ledger.test-world')
  const prepaid = await account('1240')
  const accrued = await account('2110')
  await db.transaction((tx) =>
    writeEntry(tx, orgRef as never, {
      entityId: victoria.id,
      entryDate: today,
      lines: [dr(prepaid, '450000.00'), cr(accrued, '450000.00', { contactId: vendors.steel })],
    }),
  )

  const [roof] = await db
    .select({ id: projectPhases.id })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, org),
        eq(projectPhases.projectId, input.projectId),
        eq(projectPhases.phase, 'roofing'),
      ),
    )
  if (!roof) throw new Error('No roofing phase')
  const prepayments = prepaid

  const invoicePdf = async (name: string) => {
    const bytes = samplePdf(name)
    const [idRow] = (await db.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
    if (!idRow) throw new Error('uuidv7() returned nothing')
    const key = incomingKey(org, idRow.id)
    await storage.putObject(key, bytes, 'application/pdf')
    await db.insert(files).values({
      id: idRow.id,
      organizationId: org,
      purpose: 'vendor_invoice',
      status: 'ready',
      objectKey: key,
      originalName: `${name}.pdf`,
      declaredType: 'application/pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedByUserId: officer.user.id,
      completedAt: new Date(),
    })
    return idRow.id
  }

  const { createBill } = await import('@/modules/finance/bills/draft')
  const { sendBill } = await import('@/modules/finance/bills/send')
  const { voidBill } = await import('@/modules/finance/bills/void')
  const { readUnbilled } = await import('@/modules/finance/bills/unbilled')

  const make = async (
    vendor: string,
    invoiceNumber: string,
    invoiceTotal: string,
    lines: BillInput['lines'],
    more: { po?: string; dueDate?: string; invoiceDate?: string; noFile?: boolean } = {},
  ) =>
    createBill(
      officer,
      billInput.parse({
        entityId: victoria.id,
        vendorId: vendor,
        purchaseOrderId: more.po ?? null,
        invoiceNumber,
        invoiceDate: more.invoiceDate ?? today,
        billDate: today,
        dueDate: more.dueDate ?? addDays(today, 30),
        invoiceTotal,
        invoiceFileId: more.noFile ? null : await invoicePdf(invoiceNumber),
        lines,
      }),
    )
  const send = async (bill: { id: string; version: number }) => {
    const out = await sendBill(
      officer,
      sendBillInput.parse({ id: bill.id, version: bill.version, reason: 'Checked on site' }),
    )
    return out.bill
  }
  const answer = async (billId: string, decision: 'approve' | 'reject', comment?: string) =>
    decide(
      aisha,
      { requestId: await pending(billId), decision, ...(comment && { comment }) },
      approvalPlugins(),
    )
  const vatOf = async (vendor: string) =>
    (await readVendorTax(aisha, vendor, today)).vatRegistered ? 'standard' : 'none'
  /** A free line, with VAT only where the vendor is registered. */
  const accountLine = async (vendor: string, description: string, amount: string) =>
    ({
      kind: 'account',
      accountId: prepayments,
      description,
      amount,
      vat: await vatOf(vendor),
      whtCategory: 'other_services',
    }) as const
  const gross = async (vendor: string, amount: number) =>
    ((await vatOf(vendor)) === 'standard' ? amount * 1.075 : amount).toFixed(2)
  const poLines = async (po: string, quantity?: string) =>
    (await readUnbilled(officer, { purchaseOrderId: po })).lines.map((l) => ({
      kind: 'po' as const,
      purchaseOrderLineId: l.purchaseOrderLineId,
      quantity: quantity ?? l.available,
      rate: '9800',
      vat: 'standard' as const,
      whtCategory: 'supply_goods' as const,
    }))

  // Approved, on the received PO: 200 bags, due in 3 days.
  const approvedDraft = await make(
    vendors.bua,
    'BUA-INV-50001',
    '2107000.00',
    await poLines(input.receivedPoId),
    { po: input.receivedPoId, dueDate: addDays(today, 3) },
  )
  await send(approvedDraft)
  await answer(approvedDraft.id, 'approve')

  // Approved and overdue: invoiced in the locked month, booked today, due 5 days ago.
  const overdueDraft = await make(
    vendors.piling,
    'IKP-0090',
    await gross(vendors.piling, 400000),
    [await accountLine(vendors.piling, 'Piling rig hire', '400000.00')],
    { invoiceDate: addDays(today, -40), dueDate: addDays(today, -5) },
  )
  await send(overdueDraft)
  await answer(overdueDraft.id, 'approve')

  const draft = await make(
    vendors.bua,
    'BUA-INV-50002',
    '526750.00',
    await poLines(input.partlyPoId, '50'),
    { po: input.partlyPoId, noFile: true },
  )

  const waitingDraft = await make(vendors.roofing, 'LRC-118', await gross(vendors.roofing, 25e6), [
    {
      kind: 'project',
      projectId: input.projectId,
      phaseId: roof.id,
      costRole: 'wip_construction',
      description: 'Roofing works, Blocks A and B',
      amount: '25000000.00',
      vat: await vatOf(vendors.roofing),
      whtCategory: 'building_construction',
    },
  ])
  await send(waitingDraft)

  const smallDraft = await make(vendors.bayo, 'BAYO-77', await gross(vendors.bayo, 300000), [
    await accountLine(vendors.bayo, 'Tiling snag list', '300000.00'),
  ])
  await send(smallDraft)

  const voidDraft = await make(
    vendors.lekkiSupplies,
    'LBS-31',
    await gross(vendors.lekkiSupplies, 150000),
    [await accountLine(vendors.lekkiSupplies, 'Binding wire', '150000.00')],
  )
  await voidBill(officer, { id: voidDraft.id, version: voidDraft.version, reason: 'Typed twice' })

  const backDraft = await make(
    vendors.lekkiSupplies,
    'LBS-32',
    await gross(vendors.lekkiSupplies, 180000),
    [await accountLine(vendors.lekkiSupplies, 'Nails and hinges', '180000.00')],
  )
  await send(backDraft)
  await answer(backDraft.id, 'reject', 'The invoice date is wrong')

  const ref = (b: { id: string; number: string; total: string; invoiceNumber: string }) => ({
    id: b.id,
    number: b.number,
    total: b.total,
    invoice: b.invoiceNumber,
  })
  return {
    today,
    startOn,
    lockedThrough,
    vendors,
    billingPo: { id: draftPo.id, reference: draftPo.reference, grns },
    bills: {
      approved: ref(approvedDraft),
      overdue: ref(overdueDraft),
      draft: ref(draft),
      waiting: ref(waitingDraft),
      smallBusiness: ref(smallDraft),
      voided: ref(voidDraft),
      cameBack: ref(backDraft),
    },
  }
}
