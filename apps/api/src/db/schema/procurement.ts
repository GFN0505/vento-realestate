import {
  MATERIAL_REQUEST_STATUSES,
  PO_APPROVAL_BASES,
  PO_LINE_KINDS,
  PURCHASE_ORDER_STATUSES,
  REJECT_REASONS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { vendorProfiles } from './contacts'
import { boqItems, materials } from './costs'
import { files } from './files'
import { organizations } from './organization'
import { projectAreas, projectPhases, projects } from './projects'
import { statutoryRules } from './statutory'

// Projects & site slice 4 PR 4 (plan §4): material requests and purchase orders. Organization
// scoped with composite same-organization keys (decision 0012), and every child keyed through its
// project too, so a request line, PO line, BoQ item, phase and area can't belong to another
// project. A PO belongs to its project's company (the FK makes it a database fact). Guards
// (0043) keep the PO machine, approved POs fixed and lines draft-only.

export const materialRequestStatus = pgEnum('material_request_status', MATERIAL_REQUEST_STATUSES)
export const purchaseOrderStatus = pgEnum('purchase_order_status', PURCHASE_ORDER_STATUSES)
export const poLineKind = pgEnum('po_line_kind', PO_LINE_KINDS)
export const poApprovalBasis = pgEnum('po_approval_basis', PO_APPROVAL_BASES)
export const rejectReason = pgEnum('reject_reason', REJECT_REASONS)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const user = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** A site's request for materials (MR-0001). No approval: a PM turns it into a PO. */
export const materialRequests = pgTable(
  'material_requests',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    reference: text().notNull(),
    status: materialRequestStatus().notNull().default('open'),
    neededBy: date({ mode: 'string' }).notNull(),
    areaId: uuid(),
    note: text(),
    requestedByUserId: user().notNull(),
    cancelledAt: timestamptz(),
    cancelledByUserId: user(),
    cancelledReason: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('material_requests_org_id_unique').on(t.organizationId, t.id),
    unique('material_requests_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('material_requests_org_reference_unique').on(t.organizationId, t.reference),
    foreignKey({
      name: 'material_requests_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    foreignKey({
      name: 'material_requests_area_fk',
      columns: [t.organizationId, t.projectId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.projectId, projectAreas.id],
    }),
    // The Purchases tab: a project's requests by status and needed-by.
    index('material_requests_project_status_idx').on(
      t.organizationId,
      t.projectId,
      t.status,
      t.neededBy,
    ),
    // Home's queue: open requests across projects by needed-by.
    index('material_requests_open_idx')
      .on(t.organizationId, t.status, t.neededBy)
      .where(sql`${t.status} = 'open'`),
    index('material_requests_requested_by_idx').on(t.requestedByUserId),
    index('material_requests_cancelled_by_idx').on(t.cancelledByUserId),
    check('material_requests_reference_format', sql`${t.reference} ~ '^MR-[0-9]{4,}$'`),
    check('material_requests_note_length', sql`${t.note} is null or char_length(${t.note}) <= 500`),
    check('material_requests_version_positive', sql`${t.version} >= 1`),
    check(
      'material_requests_cancelled_fields',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)
        and (${t.cancelledAt} is null) = (${t.cancelledByUserId} is null)
        and (${t.cancelledAt} is null) = (${t.cancelledReason} is null)
        and (${t.cancelledReason} is null or char_length(${t.cancelledReason}) between 3 and 300)`,
    ),
  ],
)

/** A request's line: a BoQ item (its description and unit copied) or typed; one PO line at most. */
export const materialRequestLines = pgTable(
  'material_request_lines',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    requestId: uuid().notNull(),
    position: integer().notNull(),
    boqItemId: uuid(),
    description: text().notNull(),
    unit: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    /** The PO line ordering it (a draft counts, question 13); null while it waits. */
    purchaseOrderLineId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('material_request_lines_org_id_unique').on(t.organizationId, t.id),
    unique('material_request_lines_request_position_unique').on(t.requestId, t.position),
    foreignKey({
      name: 'material_request_lines_request_fk',
      columns: [t.organizationId, t.projectId, t.requestId],
      foreignColumns: [
        materialRequests.organizationId,
        materialRequests.projectId,
        materialRequests.id,
      ],
    }),
    // Restrict: a BoQ item a request names stays (the request reads its rate and what's left).
    foreignKey({
      name: 'material_request_lines_boq_item_fk',
      columns: [t.organizationId, t.projectId, t.boqItemId],
      foreignColumns: [boqItems.organizationId, boqItems.projectId, boqItems.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'material_request_lines_po_line_fk',
      columns: [t.organizationId, t.projectId, t.purchaseOrderLineId],
      foreignColumns: [
        purchaseOrderLines.organizationId,
        purchaseOrderLines.projectId,
        purchaseOrderLines.id,
      ],
    }),
    index('material_request_lines_request_idx').on(t.organizationId, t.requestId, t.position),
    index('material_request_lines_boq_item_idx')
      .on(t.organizationId, t.boqItemId)
      .where(sql`${t.boqItemId} is not null`),
    // Each request line goes onto one PO line.
    uniqueIndex('material_request_lines_po_line_unique')
      .on(t.organizationId, t.purchaseOrderLineId)
      .where(sql`${t.purchaseOrderLineId} is not null`),
    check('material_request_lines_position', sql`${t.position} between 1 and 50`),
    check(
      'material_request_lines_description_length',
      sql`char_length(${t.description}) between 2 and 500`,
    ),
    check('material_request_lines_unit_length', sql`char_length(${t.unit}) between 1 and 16`),
    check('material_request_lines_quantity_positive', sql`${t.quantity} > 0`),
  ],
)

/**
 * A purchase order (PO-0001, numbered when drafted). Belongs to its project's company; NGN only.
 * Money columns are the lines' sums (checked at commit, 0043); VAT comes from the dated
 * statutory rule on the PO date when the vendor is VAT registered.
 */
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    reference: text().notNull(),
    vendorId: uuid().notNull(),
    status: purchaseOrderStatus().notNull().default('draft'),
    /** The Lagos day of the last draft save or send. */
    poDate: date({ mode: 'string' }).notNull(),
    deliverBy: date({ mode: 'string' }).notNull(),
    areaId: uuid(),
    siteContactName: text(),
    siteContactPhone: text(),
    paymentTerms: text(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    subtotal: numeric({ precision: 14, scale: 2 }).notNull(),
    vatAmount: numeric({ precision: 14, scale: 2 }).notNull(),
    total: numeric({ precision: 14, scale: 2 }).notNull(),
    /** The `vat.standard_rate` rule used, and its value (both or neither). */
    vatRuleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    vatRate: numeric({ precision: 7, scale: 4 }),
    approvalBasis: poApprovalBasis(),
    approvalRequestId: uuid(),
    approvedAt: timestamptz(),
    approvedByUserId: user(),
    /** What the PDF is drawn from, frozen at approval (decision 0037). */
    issuedSnapshot: jsonb(),
    pdfFileId: uuid(),
    closedAt: timestamptz(),
    closedByUserId: user(),
    closedReason: text(),
    cancelledAt: timestamptz(),
    cancelledByUserId: user(),
    cancelledReason: text(),
    createdByUserId: user().notNull(),
    updatedByUserId: user(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('purchase_orders_org_id_unique').on(t.organizationId, t.id),
    unique('purchase_orders_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('purchase_orders_org_reference_unique').on(t.organizationId, t.reference),
    unique('purchase_orders_pdf_file_unique').on(t.pdfFileId),
    // Projects with POs stay in their company: moving one would break this key (restrict).
    foreignKey({
      name: 'purchase_orders_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }).onUpdate('restrict'),
    foreignKey({
      name: 'purchase_orders_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    foreignKey({
      name: 'purchase_orders_area_fk',
      columns: [t.organizationId, t.projectId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.projectId, projectAreas.id],
    }),
    foreignKey({
      name: 'purchase_orders_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    foreignKey({
      name: 'purchase_orders_pdf_file_fk',
      columns: [t.organizationId, t.pdfFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    // The Purchases tab and a project's PO list, newest first.
    index('purchase_orders_project_status_idx').on(
      t.organizationId,
      t.projectId,
      t.status,
      t.createdAt.desc(),
    ),
    // A vendor's POs (scorecard, open POs, recent POs).
    index('purchase_orders_vendor_idx').on(t.organizationId, t.vendorId, t.status),
    // Deliveries due (Home), open POs only.
    index('purchase_orders_open_deliver_by_idx')
      .on(t.organizationId, t.status, t.deliverBy)
      .where(sql`${t.status} in ('approved', 'partially_received')`),
    index('purchase_orders_entity_idx').on(t.organizationId, t.entityId, t.status),
    // The organization-wide list, newest first.
    index('purchase_orders_org_created_idx').on(t.organizationId, t.createdAt.desc()),
    index('purchase_orders_vat_rule_idx').on(t.vatRuleId),
    index('purchase_orders_approval_request_idx').on(t.approvalRequestId),
    index('purchase_orders_approved_by_idx').on(t.approvedByUserId),
    index('purchase_orders_closed_by_idx').on(t.closedByUserId),
    index('purchase_orders_cancelled_by_idx').on(t.cancelledByUserId),
    index('purchase_orders_created_by_idx').on(t.createdByUserId),
    index('purchase_orders_updated_by_idx').on(t.updatedByUserId),
    check('purchase_orders_reference_format', sql`${t.reference} ~ '^PO-[0-9]{4,}$'`),
    check('purchase_orders_currency_ngn', sql`${t.currency} = 'NGN'`),
    check('purchase_orders_deliver_by', sql`${t.deliverBy} >= ${t.poDate}`),
    check('purchase_orders_subtotal_not_negative', sql`${t.subtotal} >= 0`),
    check(
      'purchase_orders_vat',
      sql`(${t.vatRuleId} is null) = (${t.vatRate} is null)
        and ${t.vatAmount} = case when ${t.vatRate} is null then 0
          else round(${t.subtotal} * ${t.vatRate} / 100, 2) end`,
    ),
    check('purchase_orders_total', sql`${t.total} = ${t.subtotal} + ${t.vatAmount}`),
    check(
      'purchase_orders_site_contact_name_length',
      sql`${t.siteContactName} is null or char_length(${t.siteContactName}) <= 80`,
    ),
    check(
      'purchase_orders_site_contact_phone_length',
      sql`${t.siteContactPhone} is null or char_length(${t.siteContactPhone}) <= 20`,
    ),
    check(
      'purchase_orders_payment_terms_length',
      sql`${t.paymentTerms} is null or char_length(${t.paymentTerms}) <= 120`,
    ),
    check('purchase_orders_version_positive', sql`${t.version} >= 1`),
    // Approved (and everything after it) carries when, who, its basis and the snapshot; a rule
    // basis names its request.
    check(
      'purchase_orders_approved_fields',
      sql`(${t.approvedAt} is null) = (${t.approvedByUserId} is null)
        and (${t.approvedAt} is null) = (${t.approvalBasis} is null)
        and (${t.approvedAt} is null) = (${t.issuedSnapshot} is null)
        and (${t.approvalBasis} is distinct from 'rule' or ${t.approvalRequestId} is not null)
        and (${t.status} in ('draft', 'cancelled') or ${t.approvedAt} is not null)
        and (${t.status} <> 'draft' or ${t.approvedAt} is null)`,
    ),
    check('purchase_orders_pdf_issued', sql`${t.pdfFileId} is null or ${t.approvedAt} is not null`),
    check(
      'purchase_orders_closed_fields',
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null)
        and (${t.closedAt} is null) = (${t.closedByUserId} is null)
        and (${t.closedAt} is null) = (${t.closedReason} is null)
        and (${t.closedReason} is null or char_length(${t.closedReason}) between 3 and 300)`,
    ),
    check(
      'purchase_orders_cancelled_fields',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)
        and (${t.cancelledAt} is null) = (${t.cancelledByUserId} is null)
        and (${t.cancelledAt} is null) = (${t.cancelledReason} is null)
        and (${t.cancelledReason} is null or char_length(${t.cancelledReason}) between 3 and 300)`,
    ),
  ],
)

/** A line of a PO, in one phase of its project. Changes only while the PO is a draft (0043). */
export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    purchaseOrderId: uuid().notNull(),
    position: integer().notNull(),
    kind: poLineKind().notNull(),
    boqItemId: uuid(),
    phaseId: uuid().notNull(),
    materialId: uuid(),
    description: text().notNull(),
    unit: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    rate: numeric({ precision: 14, scale: 2 }).notNull(),
    /** round(quantity × rate, 2), before VAT: what budgets and costs count. */
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    /** The BoQ item's rate when the line was saved ("₦1,200 above BoQ"). */
    boqRate: numeric({ precision: 14, scale: 2 }),
    /** The library's latest rate for the material at approval, before this PO's own rates. */
    libraryRate: numeric({ precision: 14, scale: 2 }),
    ...timestamps,
  },
  (t) => [
    unique('purchase_order_lines_org_id_unique').on(t.organizationId, t.id),
    unique('purchase_order_lines_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    unique('purchase_order_lines_po_position_unique').on(t.purchaseOrderId, t.position),
    // Lets a goods-received line name a line of its own receipt's PO (PR 6).
    unique('purchase_order_lines_org_po_id_unique').on(t.organizationId, t.purchaseOrderId, t.id),
    foreignKey({
      name: 'purchase_order_lines_po_fk',
      columns: [t.organizationId, t.projectId, t.purchaseOrderId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.projectId, purchaseOrders.id],
    }),
    // Restrict, unconditionally: a BoQ item any PO line names stays (risk 4, `item_costed`).
    foreignKey({
      name: 'purchase_order_lines_boq_item_fk',
      columns: [t.organizationId, t.projectId, t.boqItemId],
      foreignColumns: [boqItems.organizationId, boqItems.projectId, boqItems.id],
    }).onDelete('restrict'),
    // Restrict: a phase with PO lines can't be removed (`phase_in_use`).
    foreignKey({
      name: 'purchase_order_lines_phase_fk',
      columns: [t.organizationId, t.projectId, t.phaseId],
      foreignColumns: [projectPhases.organizationId, projectPhases.projectId, projectPhases.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'purchase_order_lines_material_fk',
      columns: [t.organizationId, t.materialId],
      foreignColumns: [materials.organizationId, materials.id],
    }),
    // phaseCosts: committed per phase.
    index('purchase_order_lines_phase_idx').on(t.organizationId, t.projectId, t.phaseId),
    // The BoQ's ordered quantity and `item_costed`.
    index('purchase_order_lines_boq_item_idx')
      .on(t.organizationId, t.boqItemId)
      .where(sql`${t.boqItemId} is not null`),
    index('purchase_order_lines_material_idx')
      .on(t.organizationId, t.materialId)
      .where(sql`${t.materialId} is not null`),
    check('purchase_order_lines_position', sql`${t.position} between 1 and 100`),
    check(
      'purchase_order_lines_description_length',
      sql`char_length(${t.description}) between 2 and 500`,
    ),
    check('purchase_order_lines_unit_length', sql`char_length(${t.unit}) between 1 and 16`),
    check('purchase_order_lines_quantity_positive', sql`${t.quantity} > 0`),
    check('purchase_order_lines_rate_positive', sql`${t.rate} > 0`),
    check('purchase_order_lines_amount', sql`${t.amount} = round(${t.quantity} * ${t.rate}, 2)`),
    check(
      'purchase_order_lines_boq_rate_not_negative',
      sql`${t.boqRate} is null or ${t.boqRate} >= 0`,
    ),
    check(
      'purchase_order_lines_library_rate_positive',
      sql`${t.libraryRate} is null or ${t.libraryRate} > 0`,
    ),
  ],
)

/**
 * A goods-received note (GRN-0001, numbered by the server; an offline one when it syncs), on one
 * PO. Idempotent on the phone-made `clientId` (decision 0031). Append-only (0045): only the
 * reversal is written later, once. A reversed receipt stops counting towards actual cost, the
 * PO's status and the scorecard.
 */
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    purchaseOrderId: uuid().notNull(),
    /** The PO's vendor (0045 checks), so the scorecard reads receipts without the PO. */
    vendorId: uuid().notNull(),
    reference: text().notNull(),
    clientId: uuid().notNull(),
    /** The phone's save day (Lagos). */
    receivedOn: date({ mode: 'string' }).notNull(),
    deliveryNoteNumber: text(),
    signedForBy: text().notNull(),
    recordedByUserId: user().notNull(),
    /** The phone's clock, clamped to receivedAt when it ran ahead. */
    savedOnDeviceAt: timestamptz().notNull(),
    /** When it reached Vento. */
    receivedAt: timestamptz().notNull().defaultNow(),
    queued: boolean().notNull().default(false),
    currency: char({ length: 3 }).notNull().default('NGN'),
    reversedAt: timestamptz(),
    reversedByUserId: user(),
    reversedReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('goods_receipts_org_id_unique').on(t.organizationId, t.id),
    // Lines name their receipt's PO through this key.
    unique('goods_receipts_org_po_id_unique').on(t.organizationId, t.purchaseOrderId, t.id),
    unique('goods_receipts_org_reference_unique').on(t.organizationId, t.reference),
    unique('goods_receipts_org_client_unique').on(t.organizationId, t.clientId),
    foreignKey({
      name: 'goods_receipts_po_fk',
      columns: [t.organizationId, t.projectId, t.purchaseOrderId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.projectId, purchaseOrders.id],
    }),
    // The project's company, as the PO's: a project with receipts stays in its company.
    foreignKey({
      name: 'goods_receipts_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }).onUpdate('restrict'),
    foreignKey({
      name: 'goods_receipts_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    // A PO's deliveries (the PO page, its status) by day.
    index('goods_receipts_po_idx').on(t.organizationId, t.purchaseOrderId, t.receivedOn),
    // A project's deliveries, newest first (the Purchases tab).
    index('goods_receipts_project_idx').on(t.organizationId, t.projectId, t.receivedOn.desc()),
    // The organization-wide list (goods.list without a project), newest first.
    index('goods_receipts_org_received_idx').on(
      t.organizationId,
      t.receivedOn.desc(),
      t.receivedAt.desc(),
      t.id.desc(),
    ),
    // The scorecard: a vendor's deliveries.
    index('goods_receipts_vendor_idx').on(t.organizationId, t.vendorId, t.receivedOn),
    index('goods_receipts_recorded_by_idx').on(t.recordedByUserId),
    index('goods_receipts_reversed_by_idx').on(t.reversedByUserId),
    check('goods_receipts_reference_format', sql`${t.reference} ~ '^GRN-[0-9]{4,}$'`),
    check('goods_receipts_currency_ngn', sql`${t.currency} = 'NGN'`),
    check('goods_receipts_signed_for_length', sql`char_length(${t.signedForBy}) between 2 and 80`),
    check(
      'goods_receipts_delivery_note_length',
      sql`${t.deliveryNoteNumber} is null or char_length(${t.deliveryNoteNumber}) between 1 and 40`,
    ),
    check('goods_receipts_saved_before_received', sql`${t.savedOnDeviceAt} <= ${t.receivedAt}`),
    check(
      'goods_receipts_reversed_fields',
      sql`(${t.reversedAt} is null) = (${t.reversedByUserId} is null)
        and (${t.reversedAt} is null) = (${t.reversedReason} is null)
        and (${t.reversedReason} is null or char_length(${t.reversedReason}) between 3 and 300)`,
    ),
  ],
)

/** What arrived on one PO line: accepted (uses up what's left) and rejected (doesn't). */
export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: id(),
    organizationId: org(),
    receiptId: uuid().notNull(),
    purchaseOrderId: uuid().notNull(),
    purchaseOrderLineId: uuid().notNull(),
    quantityAccepted: numeric({ precision: 14, scale: 3 }).notNull(),
    quantityRejected: numeric({ precision: 14, scale: 3 }).notNull().default('0'),
    rejectReason: rejectReason(),
    rejectNote: text(),
    /** The PO line's rate (0045 checks). */
    rate: numeric({ precision: 14, scale: 2 }).notNull(),
    /** round(accepted × rate, 2), before VAT: what actual cost counts. */
    value: numeric({ precision: 14, scale: 2 }).notNull(),
    ...timestamps,
  },
  (t) => [
    unique('goods_receipt_lines_org_id_unique').on(t.organizationId, t.id),
    unique('goods_receipt_lines_receipt_po_line_unique').on(t.receiptId, t.purchaseOrderLineId),
    foreignKey({
      name: 'goods_receipt_lines_receipt_fk',
      columns: [t.organizationId, t.purchaseOrderId, t.receiptId],
      foreignColumns: [
        goodsReceipts.organizationId,
        goodsReceipts.purchaseOrderId,
        goodsReceipts.id,
      ],
    }),
    // A line of the receipt's own PO.
    foreignKey({
      name: 'goods_receipt_lines_po_line_fk',
      columns: [t.organizationId, t.purchaseOrderId, t.purchaseOrderLineId],
      foreignColumns: [
        purchaseOrderLines.organizationId,
        purchaseOrderLines.purchaseOrderId,
        purchaseOrderLines.id,
      ],
    }),
    // phaseCosts, the BoQ's Used and what's left on a line.
    index('goods_receipt_lines_po_line_idx').on(t.organizationId, t.purchaseOrderLineId),
    index('goods_receipt_lines_receipt_idx').on(t.organizationId, t.receiptId),
    check(
      'goods_receipt_lines_quantities',
      sql`${t.quantityAccepted} >= 0 and ${t.quantityRejected} >= 0
        and ${t.quantityAccepted} + ${t.quantityRejected} > 0`,
    ),
    check(
      'goods_receipt_lines_reject_reason',
      sql`(${t.quantityRejected} > 0) = (${t.rejectReason} is not null)
        and (${t.rejectReason} is distinct from 'other' or ${t.rejectNote} is not null)
        and (${t.rejectNote} is null or (${t.rejectReason} is not null
          and char_length(${t.rejectNote}) between 1 and 200))`,
    ),
    check('goods_receipt_lines_rate_positive', sql`${t.rate} > 0`),
    check(
      'goods_receipt_lines_value',
      sql`${t.value} = round(${t.quantityAccepted} * ${t.rate}, 2)`,
    ),
  ],
)

/** Photos of the delivery note: a full file and a phone-made thumbnail each (decision 0032). */
export const goodsReceiptPhotos = pgTable(
  'goods_receipt_photos',
  {
    id: id(),
    organizationId: org(),
    receiptId: uuid().notNull(),
    position: smallint().notNull(),
    fileId: uuid().notNull(),
    thumbFileId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('goods_receipt_photos_org_id_unique').on(t.organizationId, t.id),
    unique('goods_receipt_photos_receipt_position_unique').on(t.receiptId, t.position),
    // A file belongs to one record.
    uniqueIndex('goods_receipt_photos_file_unique').on(t.fileId),
    uniqueIndex('goods_receipt_photos_thumb_file_unique').on(t.thumbFileId),
    foreignKey({
      name: 'goods_receipt_photos_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [goodsReceipts.organizationId, goodsReceipts.id],
    }),
    foreignKey({
      name: 'goods_receipt_photos_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'goods_receipt_photos_thumb_file_fk',
      columns: [t.organizationId, t.thumbFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    index('goods_receipt_photos_receipt_idx').on(t.organizationId, t.receiptId, t.position),
    check('goods_receipt_photos_position', sql`${t.position} between 0 and 9`),
    check('goods_receipt_photos_two_files', sql`${t.fileId} <> ${t.thumbFileId}`),
  ],
)
