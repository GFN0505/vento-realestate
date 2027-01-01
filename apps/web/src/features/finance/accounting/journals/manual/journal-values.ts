import {
  COUNTERPARTY_NEEDED_MESSAGE,
  type Currency,
  Decimal,
  type DraftLine,
  type JournalClears,
  type JournalDraft,
  PROJECT_NEEDED_MESSAGE,
  type SaveDraftInput,
  saveDraftInput,
} from '@vento/shared'
import { problemsOf } from '@/features/sales/form-parts'
import type { LineAccount } from '../../lines/line-accounts'
import { blankLine, type LineValues } from '../../lines/line-values'

/*
 * The Manual journal sheet's values as typed (Finance slice 5 plan §7), checked by the shared
 * schema before they're sent. Money is decimal text; `journal-balance.ts` adds it up.
 */

export type JournalLine = LineValues & {
  /** Stable across adds and removes: the line's ids and its problems hang off it. */
  key: string
  /** Project, other company and memo shown. */
  details: boolean
  /**
   * The fixed line that clears what the journal clears (Finance slice 14, decision 0095): shown
   * locked, never sent (the server adds it first), and counted in the balance at its naira.
   */
  fixed?: FixedLine
}

/** A fixed clearing line as the sheet shows it. */
export type FixedLine = {
  /** "2290 Suspense", or before the first save "Suspense" / "Wema Bank ··6789". */
  account: string
  /** The naira it posts; null for a foreign line until the server has dated its rate. */
  ngn: string | null
  currency: Currency
}

/**
 * What a new clearing journal clears (Not buyer money → Clear with a journal): the API's target,
 * and the fixed line the sheet shows until the first save names its account.
 */
export type ClearsTarget = {
  input: JournalClears
  /** "Paystack · ₦150,000.00 · 2 Jan 2027" (`clearsLabel`). */
  label: string
  side: LineValues['side']
  amount: string
  currency: Currency
  account: string
  ngn: string | null
}

export type JournalValues = {
  entityId: string
  entryOn: string
  description: string
  reason: string
  lines: JournalLine[]
}

/** Problems under their field: the journal's own, and each line's by key. */
export type JournalProblems = {
  form: Record<string, string>
  lines: Record<string, Record<string, string>>
}

export const NO_PROBLEMS: JournalProblems = { form: {}, lines: {} }

/** The journal's fields in screen order, for focusing the first problem. */
export const FORM_FIELDS = ['entityId', 'entryOn', 'description'] as const

/** A line's fields in screen order (the active side's amount is `amount`). */
export const LINE_ORDER = [
  'accountId',
  'amount',
  'fx.rate',
  'fx.source',
  'fx.date',
  'projectId',
  'counterpartyEntityId',
  'memo',
] as const

/** Each line's ids start "journal-line-l3": a line keeps its ids when others come and go. */
export const lineFormId = (key: string): string => `journal-line-${key}`

/** The journal's own fields: "journal-entryOn". */
export const journalFieldId = (field: string): string => `journal-${field}`

let made = 0
const nextKey = () => {
  made += 1
  return `l${made}`
}

/** A new line: the rate dated the journal's day (the sheet's default). */
export function newLine(entryOn: string, side: LineValues['side'] = 'debit'): JournalLine {
  return { ...blankLine(entryOn, side), key: nextKey(), details: false }
}

/** The locked clearing line first, then an empty line on the other side. */
function clearingLines(today: string, c: ClearsTarget): JournalLine[] {
  const fixed: JournalLine = {
    ...newLine(today, c.side),
    amount: c.amount,
    fixed: { account: c.account, ngn: c.ngn, currency: c.currency },
  }
  return [fixed, newLine(today, c.side === 'debit' ? 'credit' : 'debit')]
}

/** Two empty lines, a debit then a credit, dated today; a clearing journal starts fixed. */
export function newJournal(entityId: string, today: string, clears?: ClearsTarget): JournalValues {
  return {
    entityId,
    entryOn: today,
    description: '',
    reason: '',
    lines: clears
      ? clearingLines(today, clears)
      : [newLine(today, 'debit'), newLine(today, 'credit')],
  }
}

function draftLineValues(l: DraftLine): JournalLine {
  return {
    key: nextKey(),
    accountId: l.accountId,
    side: l.side,
    amount: l.amount,
    fx: l.fx
      ? { rate: new Decimal(l.fx.rate).toString(), source: l.fx.source, date: l.fx.date }
      : { rate: '', source: '', date: '' },
    projectId: l.projectId ?? '',
    counterpartyEntityId: l.counterpartyEntityId ?? '',
    memo: l.memo ?? '',
    details: Boolean(l.projectId || l.counterpartyEntityId || l.memo),
    ...(l.fixed && {
      fixed: { account: `${l.code} ${l.accountName}`, ngn: l.ngn, currency: l.currency },
    }),
  }
}

export function fromDraft(d: JournalDraft): JournalValues {
  return {
    entityId: d.entityId,
    entryOn: d.entryOn,
    description: d.description,
    reason: d.reason ?? '',
    lines: d.lines.map(draftLineValues),
  }
}

/** The values a save compares: what's shown open or shut doesn't make a journal unsaved. */
export function fingerprint(v: JournalValues): string {
  // The fixed line's words are the server's, never typed: naming its account isn't a change.
  return JSON.stringify({
    ...v,
    lines: v.lines.map(({ key: _, details: __, fixed, ...l }) => ({ ...l, fixed: Boolean(fixed) })),
  })
}

/** Nothing typed on it (a rate or its source counts; the rate date is filled in): left out. */
export const isBlank = (l: LineValues): boolean =>
  !l.accountId &&
  !l.amount.trim() &&
  !l.memo.trim() &&
  !l.projectId &&
  !l.counterpartyEntityId &&
  !l.fx.rate.trim() &&
  !l.fx.source

type Parsed =
  | { ok: true; input: Omit<SaveDraftInput, 'clientKey' | 'id' | 'version'>; keys: string[] }
  | { ok: false; problems: JournalProblems }

/** The schema's own words, except where a field is simply empty. */
const EMPTY: Readonly<Record<string, string>> = {
  accountId: 'Pick the account',
  amount: 'Enter the amount',
  'fx.rate': 'Enter the rate, like 1960 or 1960.25',
  'fx.date': 'Enter the rate date',
  'fx.source': 'Pick where the rate came from',
  entryOn: 'Pick the journal’s date',
}

function lineInput(l: JournalLine, account: LineAccount | undefined) {
  return {
    accountId: l.accountId,
    side: l.side,
    amount: l.amount,
    ...(account?.currency && {
      fx: { rate: l.fx.rate, source: l.fx.source || undefined, date: l.fx.date },
    }),
    ...(l.projectId && { projectId: l.projectId }),
    // Only while the account asks for it: a company picked under 1710, then another account
    // picked, is hidden and never sent.
    ...(account?.intercompany &&
      l.counterpartyEntityId && { counterpartyEntityId: l.counterpartyEntityId }),
    ...(l.memo.trim() && { memo: l.memo.trim() }),
  }
}

/** The journal as the API takes it, or every problem under its field. Blank lines are left out. */
export function parseJournal(
  v: JournalValues,
  accountOf: (id: string) => LineAccount | undefined,
): Parsed {
  // The fixed clearing line is the server's to add: only the person's lines are sent.
  const fixedKeys = v.lines.filter((l) => l.fixed).map((l) => l.key)
  const own = v.lines.filter((l) => !l.fixed)
  const typed = own.filter((l) => !isBlank(l))
  const lines = typed.length > 0 ? typed : own.slice(0, 1)
  const problems: JournalProblems = { form: {}, lines: {} }
  const at = (key: string) => {
    problems.lines[key] ??= {}
    return problems.lines[key]
  }
  for (const l of lines) {
    const account = accountOf(l.accountId)
    if (account?.needsProject && !l.projectId) at(l.key).projectId = PROJECT_NEEDED_MESSAGE
    if (account?.intercompany && !l.counterpartyEntityId) {
      at(l.key).counterpartyEntityId = COUNTERPARTY_NEEDED_MESSAGE
    }
  }
  if (!v.entityId) problems.form.entityId = 'Pick the company'
  const result = saveDraftInput.safeParse({
    clientKey: '00000000-0000-4000-8000-000000000000',
    entityId: v.entityId || '00000000-0000-4000-8000-000000000000',
    entryOn: v.entryOn,
    description: v.description,
    // The reason belongs to a control line: with none left, it isn't shown or sent.
    ...(v.reason.trim() &&
      lines.some((l) => accountOf(l.accountId)?.control) && { reason: v.reason }),
    lines: lines.map((l) => lineInput(l, accountOf(l.accountId))),
  })
  if (!result.success) {
    for (const [path, message] of Object.entries(problemsOf(result.error))) {
      const [head, index, ...rest] = path.split('.')
      const line = head === 'lines' && index !== undefined ? lines[Number(index)] : undefined
      const field = line ? rest.join('.') : path
      const words = EMPTY[field] && isEmpty(line ?? v, field) ? EMPTY[field] : message
      const bucket = line ? at(line.key) : problems.form
      if (!bucket[field]) bucket[field] = words
    }
  }
  const any = Object.keys(problems.form).length > 0 || Object.keys(problems.lines).length > 0
  if (any || !result.success) return { ok: false, problems }
  const { clientKey: _, ...input } = result.data
  // The server counts the fixed line first, so its problems' positions start after it.
  return { ok: true, input, keys: [...fixedKeys, ...lines.map((l) => l.key)] }
}

function isEmpty(source: JournalLine | JournalValues, field: string): boolean {
  if ('lines' in source) return field === 'entryOn' && !source.entryOn
  if (field === 'accountId') return !source.accountId
  if (field === 'amount') return !source.amount.trim()
  if (field === 'fx.rate') return !source.fx.rate.trim()
  if (field === 'fx.source') return !source.fx.source
  return field === 'fx.date' && !source.fx.date
}

type Sent = Omit<SaveDraftInput, 'clientKey' | 'id' | 'version'>

const sameMoney = (a: string | undefined, b: string | undefined) =>
  a === b || (a !== undefined && b !== undefined && new Decimal(a).eq(b))

/**
 * The draft holds exactly what was sent: a retried save refused as stale (or a create that came
 * back as an earlier draft) is then the lost answer's own doing, not someone else's change.
 */
export function holds(d: JournalDraft, sent: Sent): boolean {
  if (d.entryOn !== sent.entryOn || d.description !== sent.description.trim()) return false
  if ((d.reason ?? undefined) !== (sent.reason?.trim() || undefined)) return false
  // A clearing journal's fixed line is the server's own: only the person's lines were sent.
  const own = d.lines.filter((l) => !l.fixed)
  if (own.length !== sent.lines.length) return false
  return own.every((l, i) => {
    const s = sent.lines[i]
    return (
      s !== undefined &&
      l.accountId === s.accountId &&
      l.side === s.side &&
      sameMoney(l.amount, s.amount) &&
      sameMoney(l.fx?.rate, s.fx?.rate) &&
      l.fx?.source === s.fx?.source &&
      l.fx?.date === s.fx?.date &&
      (l.projectId ?? undefined) === s.projectId &&
      (l.counterpartyEntityId ?? undefined) === s.counterpartyEntityId &&
      (l.memo ?? undefined) === s.memo
    )
  })
}
