// Exact-match rule (3) (Finance slice 14 plan §2 rule 5): the SUB number a buyer wrote in their
// transfer's narration. "SUB-0142", "SUB0142", "SUB 0142" and "SUB/0142" all name SUB-0142; a word
// that merely contains the letters ("SUBSCRIPTION", "MSUB 12") names none. Exactly one sale must be
// named: two different numbers in one narration name none (a person decides).

const SUB_REFERENCE = /(?<![A-Z0-9])SUB[-/ ]?0*(\d{1,9})(?![0-9])/gi

/** The one subscription number a narration names, or null (none, or more than one). */
export function subNumberOf(narration: string): number | null {
  const found = new Set<number>()
  for (const m of narration.matchAll(SUB_REFERENCE)) {
    const n = Number(m[1])
    if (n > 0) found.add(n)
  }
  if (found.size !== 1) return null
  const [only] = found
  return only ?? null
}
