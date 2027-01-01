// The payment reference a buyer puts in a transfer's narration (three ways to get paid, plan §3
// rule 3; decision 0091): "SUB" + the sale number (at least four digits) + one check letter, the
// number's remainder on 23 looked up in CHECK_LETTERS. Capital letters and digits only, so a bank
// that drops hyphens or spaces can't break it. Worked out from the sale number, never stored.
// Because 23 is prime and above 9, the letter changes with every single wrong digit and every
// swap of two neighbouring digits: SUB-0124 for SUB-0142 is another real buyer.

export const CHECK_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE'

/** The check letter of sale number `n`. */
export function checkLetter(n: number): string {
  // 23 letters, so the remainder always names one.
  return CHECK_LETTERS.charAt(n % CHECK_LETTERS.length)
}

/** 142 → "SUB0142G". */
export function paymentReference(n: number): string {
  return `SUB${String(n).padStart(4, '0')}${checkLetter(n)}`
}

/**
 * "SUB0142G" → 142. Only a whole reference with its right letter reads: "SUB0142" (no letter),
 * "SUB0142X" (the wrong one) and "SUB0142GA" (a letter after it) are null.
 */
export function parsePaymentReference(s: string): number | null {
  const m = /^SUB(\d{4,9})([A-Z])$/.exec(s.trim().toUpperCase())
  if (!m?.[1] || !m[2]) return null
  const n = Number(m[1])
  return n > 0 && checkLetter(n) === m[2] ? n : null
}
