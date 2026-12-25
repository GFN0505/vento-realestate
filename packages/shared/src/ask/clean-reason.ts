// The one cleaner every free-text reason passes before Ask shows it to the model (spec point 4,
// plan ask-brick-2 §6). Owner, 25 Dec 2026: names, emails and web addresses become "someone";
// phone numbers and runs of digits become "a number" ("Paid from 0123456789, ask Mr Okafor"
// reads "Paid from a number, ask someone"). Pure: no I/O, the same answer every time.
//
// Limits (owner accepted, spec Q3): a bare first name of someone who isn't a contact on the
// record and has no title before it ("Emeka said wait") survives; a contact's name also removes
// a staff member with the same name from the reason (staff stay named in the who-fields).

/** The longest cleaned reason, "…" included. */
export const ASK_REASON_MAX = 80

const SOMEONE = 'someone'
const A_NUMBER = 'a number'

// Private-use characters stand in for the placeholders and for protected dates and amounts while
// cleaning, so a later step can't rewrite them and the letter count can leave them out. The
// input can't hold any: the whole private-use range is stripped first.
const S = '\uE000'
const N = '\uE001'
const KEPT_BASE = 0xe100
const MARKERS = '\\uE000-\\uF8FF'

const TITLES = [
  'Mr',
  'Mrs',
  'Ms',
  'Miss',
  'Dr',
  'Doctor',
  'Chief',
  'Alhaji',
  'Alhaja',
  'Alh',
  'Hajia',
  'Engr',
  'Engineer',
  'Barr',
  'Barrister',
  'Arc',
  'Pastor',
  'Rev',
  'Prof',
  'Professor',
  'Hon',
  'Sir',
  'Lady',
  'Madam',
  'Mallam',
  'Prince',
  'Princess',
  'Otunba',
  'Mazi',
  'Mama',
  'Baba',
  'Aunty',
  'Uncle',
  'Bro',
  'Sis',
  'Elder',
  'Deacon',
  'Bishop',
]

/** Words of a company's name that aren't a person's ("Okafor Homes Ltd" removes "Okafor"). */
const NOT_A_NAME = new Set([
  'ltd',
  'limited',
  'plc',
  'homes',
  'nigeria',
  'enterprises',
  'ventures',
  'company',
  'co',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
])

// Control characters (new lines included), format characters (zero-width and direction marks),
// line separators and the private-use range.
const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029\uE000-\uF8FF]/gu

const EMAIL = /[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.\p{L}{2,}/gu
const HANDLE = /(?<![\p{L}\p{M}\p{N}])@[\p{L}\p{M}\p{N}_.]+/gu

const URLS = [
  /\bhttps?:\/\/\S+/gi,
  /\bwww\.\S+/gi,
  // A bare address with a path: "okafor.ng/pay".
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*/gi,
  // A bare address on a common ending: "okafor-homes.com.ng", "pay.io".
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com\.ng|co\.uk|ng|com|org|net|io)\b/gi,
]

// Dates and amounts survive whole, even side by side ("₦1,250,000 2027-02-01"): ISO days,
// dd-mm-yyyy with one separator throughout, and comma-grouped amounts with or without a symbol.
const KEPT = [
  /(?<!\d)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g,
  /(?<!\d)(?:0?[1-9]|[12]\d|3[01])([-./])(?:0?[1-9]|1[0-2])\1(?:19|20)\d{2}(?!\d)/g,
  /[₦£$€]?(?<![\d,])\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?(?![\d,])/g,
]

// Digit groups joined by 1 to 3 characters that are neither letters, digits nor markers (spaces,
// any dash, slashes, dots, brackets, underscores), with an optional leading "+".
const DIGIT_GROUPS = new RegExp(`\\+?\\(?\\d+(?:[^\\p{L}\\p{M}\\p{N}${MARKERS}]{1,3}\\d+)*`, 'gu')
/** A phone: 7 or more digits in all ("234 5678", "01 234 5678", "0803–123–4567"). */
const PHONE_DIGITS = 7
const LONG_DIGITS = /\d{6,}/g

const TITLE_ALTS = [...TITLES, ...TITLES.map((t) => t.toUpperCase())]
  .sort((a, b) => b.length - a.length)
  .join('|')
// As written and in capitals ("MR OKAFOR"); never lower case, so "don't miss January" stays.
const TITLE_AT = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${TITLE_ALTS})(?![\\p{L}\\p{M}])`, 'gu')
const PAREN_TITLE = new RegExp(`\\s*\\(\\s*(?:${TITLE_ALTS})\\.?\\s*\\)`, 'uy')
const AFTER_TITLE = /\.?\s*/uy
const INITIAL = /\p{Lu}\.\s*/uy
const MARKER_NAME = new RegExp(S, 'uy')
const CAPITALISED = /\p{Lu}\p{M}*(?:[\p{L}\p{M}]*)(?:[-'’]\p{Lu}[\p{L}\p{M}]*)*/uy
const GAP = /\s+/uy

/** Trailing punctuation a URL match swallowed; it belongs to the sentence. */
const TRAILING = /[.,;:!?)\]'"’”]+$/

function withoutTrailing(marker: string) {
  return (match: string): string => {
    const tail = TRAILING.exec(match)?.[0] ?? ''
    return marker + tail
  }
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const letterCount = (s: string): number => (s.match(/\p{L}/gu) ?? []).length

/** Without accents: "Ébùbé" → "Ebube" (compatibility forms folded too). */
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '')

/**
 * A name as a pattern over decomposed text: any accent on any letter, either apostrophe, any
 * dash, any run of spaces.
 */
function namePattern(name: string): string {
  return Array.from(name)
    .map((c) => {
      if (/['’‘`]/.test(c)) return "['’‘`]"
      if (/[-‐‑–]/.test(c)) return '[-‐‑–]'
      if (/\s/.test(c)) return '\\s+'
      return `${escapeRegExp(c)}\\p{M}*`
    })
    .join('')
}

/** Each full name, then each of its words of 3+ letters that is a name; longest first, once each. */
function nameCandidates(names: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of names) {
    const name = fold(raw.replace(INVISIBLE, ' ')).replace(/\s+/g, ' ').trim().toLowerCase()
    if (letterCount(name) < 3) continue
    out.add(name)
    for (const word of name.split(/[\s-]+/)) {
      const bare = word.replace(/[^\p{L}'’]/gu, '')
      if (letterCount(bare) >= 3 && !NOT_A_NAME.has(bare.replace(/['’]/g, ''))) out.add(bare)
    }
  }
  return [...out].sort((a, b) => b.length - a.length)
}

function removeNames(text: string, names: readonly string[]): string {
  let out = text
  for (const name of nameCandidates(names)) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{M}\\p{N}])${namePattern(name)}(?![\\p{L}\\p{M}\\p{N}])`,
      'giu',
    )
    out = out.replace(re, S)
  }
  return out
}

/** Each whole phrase, normalised as names are; at least 3 letters; longest first, once each. */
function phraseCandidates(phrases: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of phrases) {
    const phrase = fold(raw.replace(INVISIBLE, ' ')).replace(/\s+/g, ' ').trim().toLowerCase()
    if (letterCount(phrase) >= 3) out.add(phrase)
  }
  return [...out].sort((a, b) => b.length - a.length)
}

/** Whole phrases only ("Plot 22, Folu Ayo"): never split into words, unlike names. */
function removePhrases(text: string, phrases: readonly string[]): string {
  let out = text
  for (const phrase of phraseCandidates(phrases)) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{M}\\p{N}])${namePattern(phrase)}(?![\\p{L}\\p{M}\\p{N}])`,
      'giu',
    )
    out = out.replace(re, S)
  }
  return out
}

function matchAt(re: RegExp, text: string, at: number): number {
  re.lastIndex = at
  const m = re.exec(text)
  return m ? re.lastIndex : -1
}

/**
 * Where a titled name ends: after "(Mrs)", then initials ("O.") and up to two capitalised words
 * (or a name already removed). -1 when nothing name-like follows the title.
 */
function titledEnd(text: string, at: number): number {
  let pos = at
  const paren = matchAt(PAREN_TITLE, text, pos)
  if (paren >= 0) pos = paren
  pos = matchAt(AFTER_TITLE, text, pos)
  let words = 0
  let end = -1
  while (words < 2) {
    const initial = matchAt(INITIAL, text, pos)
    if (initial >= 0) {
      end = initial
      pos = initial
      continue
    }
    const word = Math.max(matchAt(MARKER_NAME, text, pos), matchAt(CAPITALISED, text, pos))
    if (word < 0) break
    words += 1
    end = word
    const gap = matchAt(GAP, text, word)
    pos = gap >= 0 ? gap : word
  }
  // Initials eat the space after them; give it back.
  return end < 0 ? -1 : at + text.slice(at, end).trimEnd().length
}

/** "Mr Okafor's brother" → "someone's brother"; "Engr. O. Balogun" → "someone". */
function removeTitled(text: string): string {
  let out = ''
  let from = 0
  for (const m of text.matchAll(TITLE_AT)) {
    const start = m.index ?? 0
    if (start < from) continue
    const end = titledEnd(text, start + m[0].length)
    if (end < 0) continue
    out += text.slice(from, start) + S
    from = end
  }
  return out + text.slice(from)
}

/** Dates and amounts out of the way of the digit passes, put back at the end. */
function protect(text: string, kept: string[]): string {
  let out = text
  for (const re of KEPT) {
    out = out.replace(re, (match) => {
      kept.push(match)
      return String.fromCharCode(KEPT_BASE + kept.length - 1)
    })
  }
  return out
}

function restore(text: string, kept: readonly string[]): string {
  return text.replace(/[\uE100-\uF8FF]/g, (c) => kept[c.charCodeAt(0) - KEPT_BASE] ?? '')
}

function phones(match: string): string {
  const digits = (match.match(/\d/g) ?? []).length
  return digits >= PHONE_DIGITS ? N : match
}

/** Repeated placeholders become one ("someone someone" → "someone"), then single spaces. */
function collapse(text: string): string {
  return text
    .replace(new RegExp(`${S}(?:\\s*${S})+`, 'g'), S)
    .replace(new RegExp(`${N}(?:\\s*${N})+`, 'g'), N)
    .replace(/\s+/g, ' ')
    .trim()
}

/** At most 80 characters, cut at a word, ending in "…" (counted). */
function cut(text: string): string {
  const chars = Array.from(text)
  if (chars.length <= ASK_REASON_MAX) return text
  const head = chars.slice(0, ASK_REASON_MAX - 1).join('')
  const space = head.lastIndexOf(' ')
  const kept = (space > 0 ? head.slice(0, space) : head).replace(/[\s,;:.-]+$/, '')
  return `${kept}…`
}

/**
 * A free-text reason as Ask may show it, or null when too little is left to mean anything.
 * `names` are the contacts on the record (a sale's buyer and KYC director; a parcel's parties):
 * read only to remove them, each whole and word by word. `phrases` are removed only whole (a
 * parcel's name and its comma-separated parts: "Plot 22, Folu Ayo", "Plot 22", "Folu Ayo"), so
 * "plot" alone survives. A reason that tries to instruct stays quoted text: nothing here treats
 * it as anything else.
 */
export function cleanReason(
  text: string | null,
  names: readonly string[],
  phrases: readonly string[] = [],
): string | null {
  if (text === null) return null
  // Compatibility forms first (full-width digits, odd spaces), then decomposed for accents.
  let out = text.normalize('NFKC').replace(INVISIBLE, ' ').normalize('NFD')
  // Before the digit passes, so "Plot 22" is still whole.
  out = removePhrases(out, phrases)
  const kept: string[] = []
  out = out.replace(EMAIL, S)
  for (const url of URLS) out = out.replace(url, withoutTrailing(S))
  out = out.replace(HANDLE, S)
  out = protect(out, kept)
  out = out.replace(DIGIT_GROUPS, phones)
  out = out.replace(LONG_DIGITS, N)
  out = removeNames(out, names)
  out = removeTitled(out)
  out = collapse(out)
  if (letterCount(out.replaceAll(S, '').replaceAll(N, '')) < 3) return null
  out = restore(out, kept).normalize('NFC')
  return cut(out.replaceAll(S, SOMEONE).replaceAll(N, A_NUMBER))
}
