import { isUploadable } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { LetterOfOfferDocument } from '@/documents/pdf/letter-of-offer'
import { letterOfOfferFixture } from '@/test/letter-snapshots'
import { pdfText } from '@/test/pdf-text'
import { fileNameOf } from './letter-files'
import { LETTER_KINDS } from './letter-kinds'

describe('letter kinds', () => {
  it.each(Object.entries(LETTER_KINDS))('files the %s PDF under a generated purpose', (_, k) => {
    expect(isUploadable(k.filePurpose)).toBe(false)
  })

  it('reads a letter of offer and draws it with its own document and email', () => {
    const read = LETTER_KINDS.letter_of_offer.read(letterOfOfferFixture)
    expect(read?.head.number).toBe('LO-0001')
    expect(read?.document(null, false).type).toBe(LetterOfOfferDocument)
    expect(read?.email().subject).toBe(
      'Adeyemi Homes: your letter of offer for Unit B12, Victoria Gardens Phase 2',
    )
  })

  it('passes VOID through to the document', () => {
    const doc = LETTER_KINDS.letter_of_offer.read(letterOfOfferFixture)?.document(null, true)
    expect(doc && pdfText(doc)).toContain('VOID')
  })

  it('refuses a snapshot that does not read under its kind', () => {
    const { schedule: _, ...noSchedule } = letterOfOfferFixture
    expect(LETTER_KINDS.letter_of_offer.read(noSchedule)).toBeNull()
    expect(LETTER_KINDS.letter_of_offer.read({ ...letterOfOfferFixture, version: 2 })).toBeNull()
    expect(LETTER_KINDS.letter_of_offer.read(null)).toBeNull()
  })

  it('numbers a letter of offer LO-0031', () => {
    expect(LETTER_KINDS.letter_of_offer.ref(31)).toBe('LO-0031')
  })
})

describe('letter file names', () => {
  it.each([
    [{ number: 31, version: 1, status: 'issued' }, 'LO-0031.pdf'],
    [{ number: 31, version: 2, status: 'superseded' }, 'LO-0031-v2.pdf'],
    [{ number: 31, version: 1, status: 'void' }, 'LO-0031-void.pdf'],
    [{ number: 31, version: 3, status: 'void' }, 'LO-0031-v3-void.pdf'],
  ] as const)('names %o %s', (letter, name) => {
    expect(fileNameOf('letter_of_offer', letter)).toBe(name)
  })
})
