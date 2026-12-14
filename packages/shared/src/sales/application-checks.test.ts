import { describe, expect, it } from 'vitest'
import {
  applicableFields,
  applicationPhone,
  checkApplication,
  checkApplicationField,
  APPLICATION_FIELD_MESSAGES as M,
} from './application-checks'
import { NO_APPLICATION_QUESTIONS } from './applications'
import { applicationSubmissionFor } from './applications-schema'

const rules = {
  questions: NO_APPLICATION_QUESTIONS,
  sourceOfFundsRequired: true,
  today: '2026-12-14',
}

const person = {
  kind: 'individual',
  name: 'Adaeze Okonkwo',
  phoneCode: '44',
  phone: '07911 123456',
  country: 'GB',
  address: '22 Stanmore Road, London',
  idType: 'nin',
  idNumber: '12345678901',
  idScanFile: 'present',
  occupation: 'Architect',
  sourceOfFunds: 'employment',
  pep: 'no',
  declarationConfirmed: 'on',
  declarationName: 'Adaeze Okonkwo',
}

describe('application field checks', () => {
  it('passes a complete person, phone from the chosen country code', () => {
    expect(checkApplication(person, rules)).toEqual({})
    expect(applicationPhone('44', '07911 123456')).toBe('+447911123456')
    expect(applicationPhone('44', '+234 803 123 4567')).toBe('+2348031234567')
    expect(applicationPhone(undefined, '0803 123 4567')).toBe('+2348031234567')
    expect(applicationPhone('234', '12')).toBeNull()
  })

  it('uses the design’s words for empty fields, company wording for a company', () => {
    const empty = checkApplication({ kind: 'company' }, rules)
    expect(empty).toMatchObject({
      name: M.companyName,
      rcNumber: M.rcNumber,
      directorName: M.directorName,
      cacFile: M.cacFile,
      phone: M.phone,
      address: M.companyAddress,
      idType: M.idType,
      idScanFile: M.idScanFile,
      pep: M.pep,
      declarationConfirmed: M.declarationConfirmed,
      declarationName: M.declarationName,
    })
    expect(empty.occupation).toBeUndefined()
  })

  it('names the ID by its type and never repeats the number', () => {
    const passport = { ...person, idType: 'passport', idNumber: '' }
    expect(checkApplicationField('idNumber', passport, rules)).toBe(M.idNumber.passport)
    const short = checkApplicationField('idNumber', { ...person, idNumber: '123456789' }, rules)
    expect(short).toBe('NIN has 11 digits. This one has 9.')
    expect(short).not.toContain('123456789')
  })

  it('asks the passport’s country and a valid, unexpired date', () => {
    const p = { ...person, idType: 'passport', idNumber: 'A1234567' }
    expect(applicableFields(p, rules)).toEqual(
      expect.arrayContaining(['idIssuingCountry', 'idExpiresOn']),
    )
    expect(checkApplicationField('idExpiresOn', { ...p, idExpiresOn: '2026-02-30' }, rules)).toBe(
      M.idExpiresOnShape,
    )
    expect(checkApplicationField('idExpiresOn', { ...p, idExpiresOn: '2026-12-13' }, rules)).toBe(
      "This passport has expired. Use one that's still valid.",
    )
    expect(checkApplicationField('idExpiresOn', { ...p, idExpiresOn: '2026-12-14' }, rules)).toBe(
      null,
    )
  })

  it('leaves source of funds out when the rule says it isn’t needed', () => {
    const notNeeded = { ...rules, sourceOfFundsRequired: false }
    expect(applicableFields(person, notNeeded)).not.toContain('sourceOfFunds')
    expect(checkApplication({ ...person, sourceOfFunds: 'other' }, rules).sourceOfFundsNote).toBe(
      M.sourceOfFundsNote,
    )
  })

  it('lets every optional question stay blank, but a started group needs its name and phone', () => {
    const asked = {
      ...rules,
      questions: { ...NO_APPLICATION_QUESTIONS, nextOfKin: true, jointApplicant: true },
    }
    expect(checkApplication(person, asked)).toEqual({})
    expect(checkApplication({ ...person, jointRelationship: 'Sister' }, asked)).toEqual({
      jointName: M.jointName,
      jointPhone: M.groupPhone,
    })
  })
})

describe('the server schema speaks the same words', () => {
  const { idScanFile: _file, ...fields } = person

  it('parses the complete person with the phone in E.164', () => {
    const parsed = applicationSubmissionFor(rules).parse(fields)
    expect(parsed.phone).toBe('+447911123456')
    expect(parsed.answers).toEqual({ v: 1 })
  })

  it('refuses with the checks’ messages, file presence left to the route', () => {
    const out = applicationSubmissionFor(rules).safeParse({ ...fields, name: '', pep: '' })
    expect(out.success).toBe(false)
    const issues = out.success ? [] : out.error.issues.map((i) => [i.path[0], i.message])
    expect(issues).toEqual([
      ['name', M.name],
      ['pep', M.pep],
    ])
  })

  it('stores a started next of kin with the phone normalised; a blank one is left out', () => {
    const asked = { ...rules, questions: { ...NO_APPLICATION_QUESTIONS, nextOfKin: true } }
    const kin = { nextOfKinName: 'Ngozi Okonkwo', nextOfKinRelationship: 'Mother' }
    const parsed = applicationSubmissionFor(asked).parse({
      ...fields,
      ...kin,
      nextOfKinPhone: '0803 123 4567',
    })
    expect(parsed.answers.nextOfKin).toEqual({
      name: 'Ngozi Okonkwo',
      relationship: 'Mother',
      phone: '+2348031234567',
    })
    expect(applicationSubmissionFor(asked).parse(fields).answers).toEqual({ v: 1 })
  })
})
