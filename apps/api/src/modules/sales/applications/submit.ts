import {
  APPLICATION_FIELD_MESSAGES,
  APPLICATION_PAGE_WORDS,
  type ApplicationSubmission,
  applicationRef,
  applicationSubmissionFor,
  type FormSnapshot,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { salesApplicationDetails, salesApplications } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  discardReviewObjects,
  prepareReviewUpload,
  putForReview,
  type ReviewKind,
  type ReviewObject,
  recordReviewFiles,
} from '@/modules/files/files.records'
import { sealApplicationId } from '@/pii/application-ids'
import { lockKycIds } from '@/pii/rotation'
import type { Storage } from '@/storage'
import {
  APPLICATION_FORM_ACTOR,
  applicationMetadata,
  applicationTarget,
} from './application-access'
import { type FormFacts, findInterest, type LinkRow, sofRequiredFor } from './public-model'

// The one writer for a submission (plan §4 `submit.ts`, decisions 0041, 0046, 0047). The server
// never trusts the script: every field is checked again with the page's own checks and the shared
// schema, under the link's snapshot and today's sellable homes; each file is sniffed, held to its
// kind and size, and a JPEG loses its metadata. The files go to `review/` first; then one
// transaction locks the link, checks it is still open, seals and hashes the ID number, records the
// files and the details, marks the link submitted (the database's own `now()`) and audits it with
// no values and no device details. A link answered a moment ago by another submit gets the used
// link page, and this submit's objects are deleted.

export type SubmittedFile = { field: 'idScanFile' | 'cacFile'; kind: ReviewKind; bytes: Uint8Array }

export type Checked =
  | { ok: true; submission: ApplicationSubmission; files: SubmittedFile[] }
  | { ok: false; errors: Partial<Record<string, string>>; sourceOfFunds: boolean }

const P = APPLICATION_PAGE_WORDS.photo
const MIB = 1024 * 1024

function fileProblem(
  field: 'idScanFile' | 'cacFile',
  bytes: Uint8Array | null,
): { message: string } | { file: SubmittedFile } {
  if (!bytes || bytes.byteLength === 0) {
    return { message: APPLICATION_FIELD_MESSAGES[field] }
  }
  const id = field === 'idScanFile'
  // Owner, question 2: the ID is a photo only; a CAC certificate may also be a PDF.
  const prepared = prepareReviewUpload(bytes, id ? ['jpeg'] : ['jpeg', 'pdf'])
  if (prepared.ok) return { file: { field, kind: prepared.kind, bytes: prepared.bytes } }
  switch (prepared.problem) {
    case 'size':
      return { message: P.tooBig(Math.ceil(prepared.sizeBytes / MIB)) }
    case 'kind':
      return { message: id ? P.notJpeg : P.notJpegOrPdf }
    case 'unreadable':
      return { message: P.unreadable }
  }
}

/**
 * Checks a submission under the link's snapshot: the fields (the page's words), the files by
 * content, and that the home and plan chosen can still be chosen. Stores nothing.
 */
export function checkSubmission(
  facts: FormFacts,
  fields: Record<string, string>,
  files: { idScanFile: Uint8Array | null; cacFile: Uint8Array | null },
): Checked {
  const interest = (fields.interest ?? '').trim()
  const sourceOfFunds = sofRequiredFor(facts, interest)
  const rules = {
    questions: facts.snapshot.questions,
    sourceOfFundsRequired: sourceOfFunds,
    today: facts.today,
  }
  const errors: Partial<Record<string, string>> = {}
  const parsed = applicationSubmissionFor(rules).safeParse(fields)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form')
      errors[key] ??= issue.message
    }
  }
  if (interest && !findInterest(facts.interest, interest)) {
    errors.interest ??= APPLICATION_FIELD_MESSAGES.choose
  }
  const plan = (fields.planTemplateId ?? '').trim()
  if (plan && !facts.interest.plans.some((p) => p.value === plan)) {
    errors.planTemplateId ??= APPLICATION_FIELD_MESSAGES.choose
  }
  const accepted: SubmittedFile[] = []
  const wanted: ('idScanFile' | 'cacFile')[] =
    fields.kind === 'company' ? ['cacFile', 'idScanFile'] : ['idScanFile']
  for (const field of wanted) {
    const result = fileProblem(field, files[field])
    if ('message' in result) errors[field] ??= result.message
    else accepted.push(result.file)
  }
  if (!parsed.success || Object.keys(errors).length > 0) {
    return { ok: false, errors, sourceOfFunds }
  }
  return { ok: true, submission: parsed.data, files: accepted }
}

const NOT_COUNTED = new Set(['sourceOfFunds', 'sourceOfFundsNote'])

/**
 * Whether a refused submit counts towards the lock (10 lock the link). Not when the only problems
 * are ones the page couldn't have known: source of funds that a choice on step 6 made needed
 * (no JavaScript), or a home or plan that stopped being on offer while the form was open.
 */
export function countsAsRefusal(errors: Partial<Record<string, string>>): boolean {
  return Object.entries(errors).some(
    ([key, message]) =>
      !NOT_COUNTED.has(key) &&
      !(
        (key === 'interest' || key === 'planTemplateId') &&
        message === APPLICATION_FIELD_MESSAGES.choose
      ),
  )
}

export type SubmitOutcome =
  | { status: 'submitted'; name: string; reference: string }
  /** Answered, expired or withdrawn while this one was on its way. */
  | { status: 'gone' }

const FILE_NAMES = { idScanFile: 'ID photo', cacFile: 'CAC certificate' } as const

/** Writes a checked submission (see the file's header). */
export async function submitApplication(
  db: DbOrTx,
  storage: Storage,
  link: LinkRow,
  snapshot: FormSnapshot,
  checked: Extract<Checked, { ok: true }>,
): Promise<SubmitOutcome> {
  const s = checked.submission
  const objects: ReviewObject[] = []
  const put: Partial<Record<SubmittedFile['field'], ReviewObject>> = {}
  try {
    for (const f of checked.files) {
      const object = await putForReview(db, storage, link.organizationId, {
        kind: f.kind,
        bytes: f.bytes,
        name: FILE_NAMES[f.field],
      })
      objects.push(object)
      put[f.field] = object
    }
    const outcome = await db.transaction(async (tx) => {
      const where = and(
        eq(salesApplications.organizationId, link.organizationId),
        eq(salesApplications.id, link.id),
      )
      const [current] = await tx
        .select({
          live: sql<boolean>`${salesApplications.status} = 'sent' and ${salesApplications.expiresAt} > now()`,
          opened: sql<boolean>`${salesApplications.formSnapshot} is not null`,
        })
        .from(salesApplications)
        .where(where)
        .for('update')
      if (!current?.live) return 'gone' as const
      // KYC's lock (plan §4): a key rotation running now would otherwise re-hash every number
      // but this one, and the duplicate check at review would miss it.
      await lockKycIds(tx, link.organizationId)
      const sealed = await sealApplicationId(tx, link.organizationId, link.id, {
        type: s.idType,
        country: s.idType === 'passport' ? s.idIssuingCountry : null,
        number: s.idNumber,
      })
      await recordReviewFiles(tx, link.organizationId, objects)
      await tx.insert(salesApplicationDetails).values({
        organizationId: link.organizationId,
        applicationId: link.id,
        projectId: link.projectId,
        kind: s.kind,
        name: s.name,
        phone: s.phone,
        email: s.email,
        country: s.country,
        address: s.address,
        rcNumber: s.rcNumber,
        directorName: s.directorName,
        idType: s.idType,
        idIssuingCountry: s.idIssuingCountry,
        idExpiresOn: s.idExpiresOn,
        idNumberCiphertext: sealed.ciphertext,
        idNumberKeyId: sealed.keyId,
        idNumberHash: sealed.hash,
        idNumberLast4: sealed.last4,
        occupation: s.occupation,
        sourceOfFunds: s.sourceOfFunds,
        sourceOfFundsNote: s.sourceOfFundsNote,
        pep: s.pep,
        pepNote: s.pepNote,
        answers: s.answers,
        interestUnitId: s.interest && 'unitId' in s.interest ? s.interest.unitId : null,
        interestUnitTypeId: s.interest && 'unitTypeId' in s.interest ? s.interest.unitTypeId : null,
        interestPlanTemplateId: s.planTemplateId,
        declarationName: s.declarationName,
        declaredAt: sql`now()`,
        idScanFileId: put.idScanFile?.id ?? null,
        cacFileId: put.cacFile?.id ?? null,
      })
      // The database's clock: the details guard checks submitted_at = now() of this transaction.
      await tx
        .update(salesApplications)
        .set({
          // A POST with no GET before it: the options it was checked under become its snapshot.
          ...(current.opened ? {} : { formSnapshot: snapshot, openedAt: sql`now()` }),
          status: 'submitted',
          submittedAt: sql`now()`,
          version: sql`${salesApplications.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(where, eq(salesApplications.status, 'sent')))
      await recordAudit(tx, {
        organizationId: link.organizationId,
        action: 'sales.application.submitted',
        actor: APPLICATION_FORM_ACTOR,
        target: applicationTarget(link, link.projectName),
        metadata: {
          ...applicationMetadata(link),
          kind: s.kind,
          hasInterest: Boolean(s.interest || s.planTemplateId),
          filesCount: objects.length,
        },
        // A stranger's IP and browser are personal data the trail doesn't need (security review).
        withoutClient: true,
      })
      return 'submitted' as const
    })
    if (outcome === 'gone') {
      await discardReviewObjects(storage, objects)
      return { status: 'gone' }
    }
    return { status: 'submitted', name: s.name, reference: applicationRef(link.number) }
  } catch (error) {
    await discardReviewObjects(storage, objects)
    throw error
  }
}
