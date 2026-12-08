import { describe, expect, it } from 'vitest'
import {
  decidedToast,
  decisionLine,
  idLine,
  kycBadge,
  missingLine,
  pepText,
  savedToast,
  sourceText,
} from './kyc-words'

describe('kycBadge', () => {
  it('writes each status with its colour', () => {
    expect(kycBadge('not_collected', false)).toMatchObject({
      label: 'Not collected',
      tone: 'slate',
    })
    expect(kycBadge('pending', false)).toMatchObject({
      label: 'Pending verification',
      tone: 'amber',
    })
    expect(kycBadge('verified', false)).toMatchObject({ label: 'Verified', tone: 'emerald' })
    expect(kycBadge('flagged', false)).toMatchObject({ label: 'Flagged', tone: 'rose' })
  })

  it('shows an expired ID as a rose outline, whatever was decided', () => {
    expect(kycBadge('verified', true)).toEqual({ label: 'Expired ID', tone: 'rose', outline: true })
  })
})

describe('idLine', () => {
  it('never shows more than the mask', () => {
    expect(
      idLine({ idType: 'nin', idMasked: '•••••3921', idExpiresOn: null, idExpired: false }),
    ).toBe('NIN •••••3921')
  })

  it('says when a passport or licence expires, or expired', () => {
    const passport = { idType: 'passport' as const, idMasked: '•••••4921' }
    expect(idLine({ ...passport, idExpiresOn: '2030-03-03', idExpired: false })).toBe(
      'Passport •••••4921 · expires 3 Mar 2030',
    )
    expect(idLine({ ...passport, idExpiresOn: '2026-03-03', idExpired: true })).toBe(
      'Passport •••••4921 · expired 3 Mar 2026',
    )
    expect(idLine({ idType: null, idMasked: null, idExpiresOn: null, idExpired: false })).toBeNull()
  })
})

describe('the rest of the card', () => {
  it('names who decided and when', () => {
    const by = { name: 'Ngozi Adeyemi' }
    const at = '2026-11-12T10:00:00Z'
    expect(decisionLine({ outcome: 'verified', by, at, note: null, noOtherVerifier: false })).toBe(
      'Verified by Ngozi Adeyemi, 12 Nov 2026',
    )
    expect(decisionLine({ outcome: 'flagged', by, at, note: 'x', noOtherVerifier: false })).toBe(
      'Flagged by Ngozi Adeyemi, 12 Nov 2026',
    )
    expect(decisionLine(null)).toBeNull()
  })

  it('reads source of funds, PEP and what is missing', () => {
    expect(sourceText({ sourceOfFunds: 'employment', sourceOfFundsNote: null })).toBe('Employment')
    expect(sourceText({ sourceOfFunds: 'other', sourceOfFundsNote: 'Pension lump sum' })).toBe(
      'Other: Pension lump sum',
    )
    expect(pepText(false)).toBe('No')
    expect(pepText(null)).toBeNull()
    expect(missingLine(['ID scan', 'Occupation'])).toBe('Still needed: ID scan, Occupation')
  })

  it('toasts where the record stands', () => {
    expect(decidedToast('Chidi Eze', 'verified')).toBe("Chidi Eze's KYC is verified")
    expect(savedToast({ status: 'pending', missing: [] })).toBe('KYC saved · ready to verify')
    expect(savedToast({ status: 'not_collected', missing: ['ID scan'] })).toBe(
      'KYC saved · 1 detail to add',
    )
    expect(savedToast({ status: 'flagged', missing: [] })).toBe('KYC saved · still flagged')
  })
})
