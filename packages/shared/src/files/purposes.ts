// What each kind of upload may be (decision 0025). Data, not code paths: a new file feature
// (receipts, site photos, KYC) adds one entry here and one value to the `file_purpose` enum.
// No zod here, so the web's upload code can import it without the schemas.

import type { PermissionAction, PermissionModule } from '../access/permissions'
import type { FeatureKey } from '../features/catalog'

export const MIB = 1024 * 1024

/** Every upload goes to the bucket in parts of this size (the last part may be smaller). */
export const FILE_PART_SIZE = 5 * MIB

/** Part upload links last 15 minutes; the browser asks for fresh ones when they expire. */
export const PART_URL_SECONDS = 15 * 60

/** Download and preview links last 5 minutes. */
export const DOWNLOAD_URL_SECONDS = 300

/**
 * Uploads one person may have started and not finished at once: 30, so a 10-photo diary entry
 * (a full file and a thumbnail each) fits beside a stray upload (decision 0031 amends 0025).
 */
export const MAX_UPLOADS_IN_PROGRESS = 30

/**
 * File kinds we accept anywhere, with the content type the server serves them as. The server
 * decides the kind from the file's first bytes, never the name or the browser's type; the
 * extensions only let the browser's picker filter and give a first check before uploading.
 */
export const FILE_KINDS = {
  pdf: { contentType: 'application/pdf', extensions: ['pdf'], label: 'PDF' },
  jpeg: { contentType: 'image/jpeg', extensions: ['jpg', 'jpeg'], label: 'JPG' },
  png: { contentType: 'image/png', extensions: ['png'], label: 'PNG' },
  heic: { contentType: 'image/heic', extensions: ['heic', 'heif'], label: 'HEIC' },
} as const satisfies Record<
  string,
  { contentType: string; extensions: readonly string[]; label: string }
>
export type FileKind = keyof typeof FILE_KINDS

/** Browsers report HEIC (and some others) as one of these, so the extension decides at start. */
const UNKNOWN_BROWSER_TYPES = ['', 'application/octet-stream']

/** Also reported for the same kinds by some browsers and phones. */
const TYPE_ALIASES: Record<string, FileKind> = {
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/heif': 'heic',
  'image/heic-sequence': 'heic',
  'image/heif-sequence': 'heic',
  'application/x-pdf': 'pdf',
}

export type FilePurposeDef = {
  /**
   * The catalog feature; unavailable → NOT_FOUND, as the middleware would answer. null: a
   * platform purpose with no flag (a brand logo).
   */
  feature: FeatureKey | null
  /** The permission an upload needs; missing → FORBIDDEN. */
  module: PermissionModule
  action: PermissionAction
  /** Completes "Only … can ___." in the refusal. */
  doing: string
  maxBytes: number
  kinds: readonly FileKind[]
  /** Shown when the file isn't one of `kinds`. */
  kindMessage: string
  /**
   * Refuse a file that carries camera metadata (Exif, XMP, IPTC) at completion: the phone
   * re-encodes site photos without it, so one that has it skipped that step (decision 0032).
   */
  rejectMetadata?: true
  /**
   * `false`: only the server writes files for this purpose (a generated document, decision
   * 0037); starting an upload for it is NOT_FOUND.
   */
  uploadable?: false
  /**
   * The record it goes on needs access to every company and project (a vendor's certificate,
   * decision B), so members with limits can't upload one either: FORBIDDEN
   * `all_entities_required`.
   */
  wholeOrganization?: true
  /**
   * The narrowest an image may be, in pixels, read from the PNG or JPEG header at completion
   * (a logo has to print sharp). Refused with `kindMessage` and `invalidReason`.
   */
  minWidth?: number
  /** The BAD_REQUEST reason for a wrong kind, size or width; `file_type` / `file_too_large` when absent. */
  invalidReason?: 'logo_invalid'
  /**
   * Held for review (decision 0047): written only by the server under `review/`, with no
   * uploader, attached but erasable. Released files go `deleting` and the files sweep removes them.
   */
  heldForReview?: true
}

// Append only: each is a value of the `file_purpose` enum.
export const FILE_PURPOSE_KEYS = [
  'title_document',
  'milestone_evidence',
  'site_photo',
  'vendor_certificate',
  'delivery_note',
  'purchase_order_pdf',
  'kyc_document',
  'brand_logo',
  'letter_of_offer_pdf',
  'receipt_pdf',
  'application_document',
  'allocation_letter_pdf',
  'sales_contract',
  'vendor_invoice',
  'wht_credit_note_pdf',
  'transfer_proof',
] as const
export type FilePurpose = (typeof FILE_PURPOSE_KEYS)[number]

export const FILE_PURPOSES = {
  title_document: {
    feature: 'land',
    module: 'land',
    action: 'create',
    doing: 'upload title documents',
    maxBytes: 25 * MIB,
    kinds: ['pdf', 'jpeg', 'png', 'heic'],
    kindMessage: 'Upload a PDF or a photo (JPG, PNG or HEIC).',
  },
  /** Photos or a certificate behind a milestone marked done (Projects; marking done is edit). */
  milestone_evidence: {
    feature: 'projects',
    module: 'projects',
    action: 'edit',
    doing: 'add milestone evidence',
    maxBytes: 25 * MIB,
    kinds: ['pdf', 'jpeg', 'png', 'heic'],
    kindMessage: 'Upload a PDF or a photo (JPG, PNG or HEIC).',
  },
  /**
   * A site diary photo or its thumbnail, compressed on the phone (decision 0032): JPEG only,
   * without camera metadata. Adding a diary entry is create.
   */
  site_photo: {
    feature: 'projects.site_diary',
    module: 'projects',
    action: 'create',
    doing: 'add site photos',
    maxBytes: 4 * MIB,
    kinds: ['jpeg'],
    kindMessage: 'Add a photo (JPG).',
    rejectMetadata: true,
  },
  /** A vendor's COREN, CORBON, ARCON or other certificate (slice 4); adding one is edit. */
  vendor_certificate: {
    feature: 'projects.procurement',
    module: 'projects',
    action: 'edit',
    doing: 'add vendor certificates',
    wholeOrganization: true,
    maxBytes: 25 * MIB,
    kinds: ['pdf', 'jpeg', 'png', 'heic'],
    kindMessage: 'Upload a PDF or a photo (JPG, PNG or HEIC).',
  },
  /**
   * A photo of a delivery note (slice 4), compressed on the phone like site photos (decision
   * 0032): JPEG only, without camera metadata. Receiving goods is create.
   */
  delivery_note: {
    feature: 'projects.procurement',
    module: 'projects',
    action: 'create',
    doing: 'receive goods',
    maxBytes: 4 * MIB,
    kinds: ['jpeg'],
    kindMessage: 'Add a photo (JPG).',
    rejectMetadata: true,
  },
  /** A purchase order's PDF, rendered and stored by the server (decision 0037), never uploaded. */
  purchase_order_pdf: {
    feature: 'projects.procurement',
    module: 'projects',
    action: 'view',
    doing: 'download purchase orders',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'Purchase order PDFs are made by Vento Real Estate.',
    uploadable: false,
  },
  /**
   * A buyer's ID scan or CAC certificate (Sales slice 2). Photos are re-encoded on the phone
   * without location data (owner answer 12), so a JPEG with metadata is refused. Uploading
   * needs Compliance edit: a scan shows the whole ID number (owner answer 2).
   */
  kyc_document: {
    feature: 'sales',
    module: 'compliance',
    action: 'edit',
    doing: 'add KYC documents',
    maxBytes: 10 * MIB,
    kinds: ['pdf', 'jpeg'],
    kindMessage: 'Upload a PDF or a photo (JPG). Photos are prepared on your phone.',
    rejectMetadata: true,
  },
  /**
   * The organization's or a company's logo (Sales slice 3, branding): PNG or JPEG only (no SVG,
   * which can carry scripts), at least 400 px wide, up to 2 MB. The web resizes it to at most
   * 1,200 px wide first. Platform: no flag. Served to public pages only through their token routes.
   */
  brand_logo: {
    feature: null,
    module: 'settings',
    action: 'edit',
    doing: 'change branding',
    maxBytes: 2 * MIB,
    kinds: ['png', 'jpeg'],
    kindMessage: 'Use a PNG or JPG logo, at least 400 px wide and up to 2 MB.',
    minWidth: 400,
    invalidReason: 'logo_invalid',
  },
  /** A letter of offer (Sales slice 3), rendered and stored by the server per version (0037). */
  letter_of_offer_pdf: {
    feature: 'sales',
    module: 'sales',
    action: 'view',
    doing: 'download letters of offer',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'Letters of offer are made by Vento Real Estate.',
    uploadable: false,
  },
  /**
   * A receipt (payments slice 2), rendered and stored by the server (0037): the issued one, and a
   * "Reversed" re-render after a reversal. Links come from the receipt procedures only.
   */
  receipt_pdf: {
    feature: 'finance',
    module: 'finance',
    action: 'view',
    doing: 'download receipts',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'Receipts are made by Vento Real Estate.',
    uploadable: false,
  },
  /**
   * A prospect's ID photo or CAC certificate from the application form (Sales slice 4, decision
   * 0047). Only the public submit writes it, straight to `review/` with no uploader, JPEGs
   * cleaned of metadata on the server. The ID is a photo only (owner, question 2); the CAC
   * certificate may be a PDF too, which the submit checks per document. Reading one fails closed
   * to Compliance edit, as KYC documents (security review L1); the review's scan link checks the
   * same.
   */
  application_document: {
    feature: 'sales.applications',
    module: 'compliance',
    action: 'edit',
    doing: 'open application documents',
    maxBytes: 10 * MIB,
    kinds: ['jpeg', 'pdf'],
    kindMessage: 'Add a photo of your ID (JPG). A CAC certificate may also be a PDF.',
    uploadable: false,
    heldForReview: true,
  },
  /**
   * An allocation letter (Sales slice 6), rendered and stored by the server (0037), as the letter
   * of offer. Links come from the letter procedures only.
   */
  allocation_letter_pdf: {
    feature: 'sales',
    module: 'sales',
    action: 'view',
    doing: 'download allocation letters',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'Allocation letters are made by Vento Real Estate.',
    uploadable: false,
  },
  /**
   * A signed contract of sale (Sales slice 6), scanned and uploaded by staff: one PDF, checked by
   * content. Reading one also needs Compliance view (the contract services check it).
   */
  sales_contract: {
    feature: 'sales',
    module: 'sales',
    action: 'edit',
    doing: 'upload signed contracts',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'Upload the signed contract as one PDF, up to 25 MB.',
  },
  /** The vendor's invoice behind a bill (Finance slice 8, Q8): a PDF or a phone photo. */
  vendor_invoice: {
    feature: 'finance.vendor_bills',
    module: 'finance',
    action: 'create',
    doing: 'attach invoices to bills',
    maxBytes: 25 * MIB,
    kinds: ['pdf', 'jpeg', 'png', 'heic'],
    kindMessage: 'Upload a PDF or a photo (JPG, PNG or HEIC).',
  },
  /**
   * A WHT credit note (Finance slice 10, decision 0085), rendered and stored by the server from
   * its frozen snapshot (0037), and its "Cancelled" re-render (0086). Links come from the Taxes
   * procedures only.
   */
  wht_credit_note_pdf: {
    feature: 'finance.tax',
    module: 'finance',
    action: 'view',
    doing: 'download WHT credit notes',
    maxBytes: 25 * MIB,
    kinds: ['pdf'],
    kindMessage: 'WHT credit notes are made by Vento Real Estate.',
    uploadable: false,
  },
  /**
   * The bank's receipt a buyer may attach to "I've sent it" (three ways to get paid B3b, plan
   * §4; `finance.transfer_proof`). Only the public payment page writes it, straight to `review/`
   * with no uploader: a JPEG, PNG or PDF by its content, photos cleaned of location data on the
   * server. Finance only downloads it (never inline, every link audited); it is deleted 90 days
   * after its notice is closed, because the receipt is the record.
   */
  transfer_proof: {
    feature: 'finance.transfer_proof',
    module: 'finance',
    action: 'view',
    doing: 'download transfer receipts',
    maxBytes: 5 * MIB,
    kinds: ['jpeg', 'png', 'pdf'],
    kindMessage: "Attach a photo (JPG or PNG) or a PDF of your bank's receipt.",
    uploadable: false,
    heldForReview: true,
  },
} as const satisfies Record<FilePurpose, FilePurposeDef>

/** Whether people may upload files for this purpose (generated documents aren't). */
export function isUploadable(purpose: FilePurpose): boolean {
  return (FILE_PURPOSES[purpose] as FilePurposeDef).uploadable !== false
}

/** Whether files of this purpose live under `review/` and may be erased (decision 0047). */
export function isHeldForReview(purpose: FilePurpose): boolean {
  return (FILE_PURPOSES[purpose] as FilePurposeDef).heldForReview === true
}

/** The largest file any purpose accepts (the contract's outer bound). */
export const MAX_FILE_BYTES = Math.max(...Object.values(FILE_PURPOSES).map((p) => p.maxBytes))

/** How many parts a file of this size is uploaded in. */
export function partCount(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / FILE_PART_SIZE))
}

/** The exact bytes part `partNumber` carries: FILE_PART_SIZE, the remainder for the last. */
export function partBytes(sizeBytes: number, partNumber: number): number {
  return partNumber < partCount(sizeBytes)
    ? FILE_PART_SIZE
    : sizeBytes - (partCount(sizeBytes) - 1) * FILE_PART_SIZE
}

/** "31 MB", "4.2 MB", "25.3 MB": never rounds an over-limit file down to the limit. */
export function formatFileSize(bytes: number, limit?: number): string {
  const mb = bytes / MIB
  const whole = Math.round(mb)
  if (limit !== undefined && bytes > limit && whole * MIB <= limit) {
    // Just over the limit: round up, so it never reads "25 MB. Upload files up to 25 MB."
    return `${Math.ceil(mb * 10) / 10} MB`
  }
  if (mb < 10) return `${Math.max(0.1, Math.round(mb * 10) / 10)} MB`
  return `${whole} MB`
}

export function tooLargeMessage(sizeBytes: number, purpose: FilePurpose): string {
  const max = FILE_PURPOSES[purpose].maxBytes
  return `This file is ${formatFileSize(sizeBytes, max)}. Upload files up to ${formatFileSize(max)}.`
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/**
 * The kind the browser claims, from its type or (when it doesn't know) the extension. Only a
 * first check before uploading; completion sniffs the bytes.
 */
export function declaredKind(name: string, type: string): FileKind | null {
  const t = type.trim().toLowerCase()
  if (!UNKNOWN_BROWSER_TYPES.includes(t)) {
    const kinds = Object.entries(FILE_KINDS) as [FileKind, (typeof FILE_KINDS)[FileKind]][]
    return kinds.find(([, k]) => k.contentType === t)?.[0] ?? TYPE_ALIASES[t] ?? null
  }
  const ext = extensionOf(name)
  const kinds = Object.entries(FILE_KINDS) as [FileKind, (typeof FILE_KINDS)[FileKind]][]
  return kinds.find(([, k]) => (k.extensions as readonly string[]).includes(ext))?.[0] ?? null
}

export type FileProblem = {
  reason: 'file_type' | 'file_too_large' | 'logo_invalid'
  message: string
}

/**
 * The refusal for a file this purpose can't take: the purpose's own single message when it has
 * one (a logo: kind, size and width share one line), else the general one.
 */
export function purposeProblem(
  purpose: FilePurpose,
  general: { reason: 'file_type' | 'file_too_large'; message: string },
): FileProblem {
  const def = FILE_PURPOSES[purpose] as FilePurposeDef
  return def.invalidReason ? { reason: def.invalidReason, message: def.kindMessage } : general
}

/**
 * Why this file can't be uploaded for this purpose, or null. The web checks before starting
 * (no wasted bandwidth); the server checks again at start and sniffs the bytes at the end.
 */
export function fileProblem(
  purpose: FilePurpose,
  file: { name: string; size: number; type: string },
): FileProblem | null {
  const def = FILE_PURPOSES[purpose]
  const kind = declaredKind(file.name, file.type)
  if (!kind || !(def.kinds as readonly FileKind[]).includes(kind)) {
    return purposeProblem(purpose, { reason: 'file_type', message: def.kindMessage })
  }
  if (file.size > def.maxBytes) {
    return purposeProblem(purpose, {
      reason: 'file_too_large',
      message: tooLargeMessage(file.size, purpose),
    })
  }
  return null
}

/** The `accept` attribute for a file input, e.g. ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,…". */
export function acceptFor(purpose: FilePurpose): string {
  const kinds = FILE_PURPOSES[purpose].kinds.map((k) => FILE_KINDS[k])
  return [
    ...kinds.flatMap((k) => k.extensions.map((e) => `.${e}`)),
    ...kinds.map((k) => k.contentType),
  ].join(',')
}
