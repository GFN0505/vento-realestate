import { checkLetter } from '../payments/payment-reference'

// Exact-match rule (3) (Finance slice 14 plan §2 rule 5): the sale a buyer named in their
// transfer's narration. "SUB-0142", "SUB0142", "SUB 0142" and "SUB/0142" all name SUB-0142; a word
// that merely contains the letters ("SUBSCRIPTION", "MSUB 12") names none. Exactly one sale must be
// named: two different numbers in one narration name none (a person decides).
// Three ways to get paid (plan §3 rule 3, owner 1 Jan 2027): a single letter after the digits,
// touching them or after one separator ("SUB0142G", "SUB0142 G", "SUB-0142-G", "SUB0142.G"), with
// no letter after it, is the payment reference's check letter. The right one reads as the sale; a
// wrong one ("SUB0142X", or "SUB0124G" typed for SUB0142G) makes the line a Check, never Exact. The
// first letter of a word ("SUB0142 GARBA") or a letter run into the next word ("SUB0124GADAEZE")
// is no check letter: the line reads as the bare sale number, Exact as before (decision 0094
// unchanged; the limit is recorded in 0096).

// Group 2: letters touching the digits (a check letter only when there's exactly one). Group 3: a
// lone letter after one separator, followed by a non-letter or the end.
const SUB_REFERENCE =
  /(?<![A-Z0-9])SUB[-/ ]?0*(\d{1,9})(?![0-9])(?:([A-Z]+)|[-/ .]([A-Z])(?![A-Z]))?/gi

export type SubReference = {
  number: number
  /** `none`: a bare sale number; `right` or `wrong`: a payment reference's check letter. */
  letter: 'none' | 'right' | 'wrong'
}

/** The one sale a narration names and how its check letter read, or null (none, or several). */
export function subReferenceOf(narration: string): SubReference | null {
  const found = new Map<number, SubReference['letter']>()
  for (const m of narration.matchAll(SUB_REFERENCE)) {
    const n = Number(m[1])
    if (!(n > 0)) continue
    const tail = (m[2] ?? m[3] ?? '').toUpperCase()
    const letter = tail.length !== 1 ? 'none' : tail === checkLetter(n) ? 'right' : 'wrong'
    // Named twice: one wrong letter is enough to make a person look.
    const before = found.get(n)
    found.set(n, before === 'wrong' ? 'wrong' : letter === 'none' && before ? before : letter)
  }
  if (found.size !== 1) return null
  const [only] = found
  return only ? { number: only[0], letter: only[1] } : null
}

/** The one subscription number a narration names, or null (none, or more than one). */
export function subNumberOf(narration: string): number | null {
  return subReferenceOf(narration)?.number ?? null
}
