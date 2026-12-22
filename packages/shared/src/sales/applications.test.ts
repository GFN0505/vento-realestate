import { describe, expect, it } from 'vitest'
import { auditWhat } from '../audit/labels'
import { FILE_PURPOSES } from '../files/purposes'
import { saveApplicationFormInput } from './application-form-schema'
import {
  APPLICATION_ERASED_REASON_LABELS,
  APPLICATION_ERASED_REASONS,
  APPLICATION_QUESTIONS,
  applicationPrivacyNotice,
  applicationRef,
  applicationSofRequired,
  applicationStatusAt,
  applicationStepsFor,
  DEFAULT_APPLICATION_DECLARATION,
  firstName,
  isDefaultDeclaration,
  NO_APPLICATION_QUESTIONS,
} from './applications'
import {
  acceptApplicationInput,
  applicationAnswers,
  applicationSubmissionFor,
  declineApplicationInput,
  sendApplicationInput,
} from './applications-schema'

// Sales slice 4 shared rules (plan §12 *Shared*).

const verified = { value: '5000000.00', verifiedAt: '2026-11-01' }
const ID = '01900000-0000-7000-8000-000000000001'

describe('application rules', () => {
  it('numbers and reads statuses as they are now', () => {
    expect(applicationRef(31)).toBe('APP-0031')
    const past = new Date('2026-12-01T00:00:00Z')
    const now = new Date('2026-12-14T00:00:00Z')
    expect(applicationStatusAt('sent', past, now)).toBe('expired')
    expect(applicationStatusAt('sent', new Date('2026-12-20T00:00:00Z'), now)).toBe('sent')
    expect(applicationStatusAt('submitted', past, now)).toBe('submitted')
  })

  it('asks source of funds unless a verified rule puts the chosen price below it', () => {
    expect(applicationSofRequired(null, '1000000.00')).toBe(true)
    expect(applicationSofRequired({ value: '5000000.00', verifiedAt: null }, '100.00')).toBe(true)
    expect(applicationSofRequired(verified, null)).toBe(true)
    expect(applicationSofRequired(verified, '4999999.99')).toBe(false)
    expect(applicationSofRequired(verified, '5000000.00')).toBe(true)
  })

  it('first names, the default declaration and the privacy notice', () => {
    expect(firstName('  Adaeze  Okonkwo ')).toBe('Adaeze')
    expect(isDefaultDeclaration(` ${DEFAULT_APPLICATION_DECLARATION} `)).toBe(true)
    expect(isDefaultDeclaration('Something else entirely written here.')).toBe(false)
    const notice = applicationPrivacyNotice('Victoria Gardens Dev. Ltd', 'sales@vg.ng')
    for (const part of [
      'Victoria Gardens Dev. Ltd holds these details',
      'anti-money-laundering',
      'deleted after 90 days',
      'for as long as the law requires',
      'in the EU',
      'write to sales@vg.ng',
      'Nigeria Data Protection Commission (NDPC)',
    ]) {
      expect(notice).toContain(part)
    }
    expect(applicationPrivacyNotice('VG', null)).toContain("object to how they're used, ask VG.")
  })

  it('puts the company’s questions in the More step, or leaves the step out', () => {
    expect(applicationStepsFor(NO_APPLICATION_QUESTIONS).map((s) => s.key)).not.toContain('more')
    const more = applicationStepsFor({ ...NO_APPLICATION_QUESTIONS, nextOfKin: true }).find(
      (s) => s.key === 'more',
    )
    expect(more?.fields.map((f) => f.key)).toEqual([
      'nextOfKinName',
      'nextOfKinRelationship',
      'nextOfKinPhone',
    ])
    expect(APPLICATION_QUESTIONS).toHaveLength(5)
  })
})

describe('application schemas', () => {
  it('send: a unit or a type, never both; a prospect phone normalised', () => {
    const ok = sendApplicationInput.parse({
      projectId: ID,
      prospect: { name: 'Tolu Adebayo', phone: '+234 803 123 4567' },
      interest: { unitId: ID },
    })
    expect(ok.prospect?.phone).toBe('+2348031234567')
    expect(
      sendApplicationInput.safeParse({ projectId: ID, interest: { unitId: ID, unitTypeId: ID } })
        .success,
    ).toBe(false)
    expect(
      sendApplicationInput.parse({ projectId: ID, prospect: { name: '' } }).prospect?.name,
    ).toBe(null)
  })

  it('decline: Other needs a note', () => {
    const r = declineApplicationInput.safeParse({ id: ID, expectedVersion: 2, reason: 'other' })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(['note'])
    expect(
      declineApplicationInput.parse({ id: ID, expectedVersion: 2, reason: 'duplicate' }).note,
    ).toBeUndefined()
  })

  it('form options: a declaration of at least 20 characters; KYC can’t be switched off', () => {
    const base = {
      entityId: ID,
      expectedVersion: 0,
      questions: NO_APPLICATION_QUESTIONS,
      intro: '',
      declaration: 'Too short',
    }
    expect(saveApplicationFormInput.safeParse(base).success).toBe(false)
    const ok = saveApplicationFormInput.parse({
      ...base,
      declaration: DEFAULT_APPLICATION_DECLARATION,
    })
    expect(ok.intro).toBeNull()
    expect(
      saveApplicationFormInput.safeParse({
        ...base,
        declaration: DEFAULT_APPLICATION_DECLARATION,
        questions: { ...NO_APPLICATION_QUESTIONS, kyc: false },
      }).success,
    ).toBe(false)
  })

  it('answers v1 round-trip', () => {
    const answers = {
      v: 1 as const,
      nextOfKin: { name: 'Ngozi Okonkwo', relationship: 'Sister', phone: '+2348030000000' },
      preferredContact: 'whatsapp' as const,
    }
    expect(applicationAnswers.parse(JSON.parse(JSON.stringify(answers)))).toEqual(answers)
  })
})

describe('application submission', () => {
  const rules = {
    questions: NO_APPLICATION_QUESTIONS,
    sourceOfFundsRequired: true,
    today: '2026-12-14',
  }
  const person = {
    kind: 'individual',
    name: 'Adaeze Okonkwo',
    phone: '+2348039876543',
    country: 'NG',
    address: '14 Admiralty Way, Lekki',
    idType: 'nin',
    idNumber: '12345678901',
    occupation: 'Architect',
    sourceOfFunds: 'employment',
    pep: 'no',
    declarationConfirmed: 'on',
    declarationName: 'Adaeze Okonkwo',
  }
  const issues = (fields: Record<string, string>, r = rules) => {
    const out = applicationSubmissionFor(r).safeParse(fields)
    return out.success
      ? {}
      : Object.fromEntries(out.error.issues.map((i) => [i.path[0], i.message]))
  }

  it('accepts a complete person', () => {
    expect(issues(person)).toEqual({})
  })

  it('says a 9-digit NIN is short without repeating it', () => {
    const got = issues({ ...person, idNumber: '123456789' })
    expect(got.idNumber).toBeDefined()
    expect(got.idNumber).not.toContain('123456789')
  })

  it('refuses an expired passport and a company without an RC number', () => {
    expect(
      issues({
        ...person,
        idType: 'passport',
        idNumber: 'A12345678',
        idIssuingCountry: 'NG',
        idExpiresOn: '2026-01-01',
      }).idExpiresOn,
    ).toContain('expired')
    expect(issues({ ...person, kind: 'company', directorName: 'Adaeze Okonkwo' }).rcNumber).toBe(
      'Enter the RC number',
    )
  })

  it('takes the joint applicant only when the company asks', () => {
    const withJoint = {
      ...person,
      jointName: 'Chidi Okonkwo',
      jointRelationship: 'Husband',
      jointPhone: '+2348031112222',
    }
    const asked = { ...rules, questions: { ...NO_APPLICATION_QUESTIONS, jointApplicant: true } }
    const parsed = applicationSubmissionFor(asked).parse(withJoint) as { answers: unknown }
    expect(parsed.answers).toMatchObject({ jointApplicant: { name: 'Chidi Okonkwo' } })
    const ignored = applicationSubmissionFor(rules).parse(withJoint) as { answers: unknown }
    expect(ignored.answers).toEqual({ v: 1 })
  })
})

describe('application documents', () => {
  it('are read with Compliance edit, as KYC documents, never only Sales view (fail closed)', () => {
    expect(FILE_PURPOSES.application_document).toMatchObject({
      module: 'compliance',
      action: 'edit',
      uploadable: false,
      heldForReview: true,
    })
  })
})

describe('review and Accept (PR 3)', () => {
  const id = '01930000-0000-7000-8000-000000000001'
  it('accepts as a new buyer or as a chosen contact, never both', () => {
    expect(
      acceptApplicationInput.safeParse({ id, expectedVersion: 2, as: { mode: 'new' } }).success,
    ).toBe(true)
    expect(
      acceptApplicationInput.safeParse({
        id,
        expectedVersion: 2,
        as: { mode: 'existing', contactId: id },
      }).success,
    ).toBe(true)
    expect(
      acceptApplicationInput.safeParse({ id, expectedVersion: 2, as: { mode: 'existing' } })
        .success,
    ).toBe(false)
    expect(acceptApplicationInput.safeParse({ id, expectedVersion: 2 }).success).toBe(false)
  })

  it('names every erasure reason in plain words, in the audit trail too', () => {
    for (const reason of APPLICATION_ERASED_REASONS) {
      expect(APPLICATION_ERASED_REASON_LABELS[reason]).toMatch(/^[A-Z0-9]/)
    }
    expect(APPLICATION_ERASED_REASON_LABELS.not_reviewed).toBe('Not reviewed in time')
    expect(
      auditWhat('sales.application.erased', {
        targetLabel: 'APP-0031',
        metadata: { reason: 'not_reviewed' },
      }),
    ).toContain('not reviewed in time')
  })

  it('tells the applicant an unreviewed application is deleted too', () => {
    expect(applicationPrivacyNotice('Victoria Homes Ltd', null)).toMatch(/nobody reviews it/)
  })
})
