import {
  COUNTERPARTY_NEEDED_MESSAGE,
  controlReasonNeededMessage,
  PROJECT_NEEDED_MESSAGE,
  TOO_FEW_LINES_MESSAGE,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  BANK,
  byId,
  DUE_FROM,
  draft,
  PAYABLES,
  PREPAYMENTS,
  SITE,
  STERLING,
  VICTORIA,
} from './journal.fixture'
import { fillOnPick, sendBlock, totalsOf } from './journal-balance'
import {
  fromDraft,
  holds,
  type JournalLine,
  type JournalValues,
  newJournal,
  newLine,
  parseJournal,
} from './journal-values'

const accountOf = byId()
const line = (patch: Partial<JournalLine>): JournalLine => ({ ...newLine('2026-12-12'), ...patch })
const journal = (lines: JournalLine[], patch: Partial<JournalValues> = {}): JournalValues => ({
  ...newJournal(VICTORIA, '2026-12-12'),
  description: 'Prepaid site insurance',
  lines,
  ...patch,
})
const insurance = () => [
  line({ accountId: PREPAYMENTS.id, side: 'debit', amount: '1250000' }),
  line({ accountId: BANK.id, side: 'credit', amount: '1250000' }),
]

describe('a new journal', () => {
  it('starts with today, a debit line and a credit line, the rate dated the journal', () => {
    const v = newJournal(VICTORIA, '2026-12-26')
    expect(v.entryOn).toBe('2026-12-26')
    expect(v.lines.map((l) => l.side)).toEqual(['debit', 'credit'])
    expect(v.lines[0]?.fx.date).toBe('2026-12-26')
    expect(new Set(v.lines.map((l) => l.key)).size).toBe(2)
  })

  it('reads a saved draft back as typed values, details open where it has one', () => {
    const v = fromDraft(draft())
    expect(v.description).toBe('Prepaid site insurance')
    expect(v.lines.map((l) => [l.accountId, l.side, l.amount])).toEqual([
      [PREPAYMENTS.id, 'debit', '1250000.00'],
      [BANK.id, 'credit', '1250000.00'],
    ])
  })
})

describe('the balance', () => {
  it('adds each side in naira, a foreign line at its rate', () => {
    const t = totalsOf(
      [
        line({
          accountId: STERLING.id,
          side: 'debit',
          amount: '12600',
          fx: { rate: '1960', source: 'cbn_official', date: '2026-12-12' },
        }),
        line({ accountId: PREPAYMENTS.id, side: 'credit', amount: '24696000' }),
      ],
      accountOf,
    )
    expect(t).toEqual({
      debits: '24696000.00',
      credits: '24696000.00',
      difference: '0.00',
      balanced: true,
    })
  })

  it('isn’t balanced at zero, and says the difference to the kobo', () => {
    expect(totalsOf([line({}), line({})], accountOf).balanced).toBe(false)
    const t = totalsOf(
      [
        line({ accountId: PREPAYMENTS.id, amount: '100.10' }),
        line({ accountId: BANK.id, side: 'credit', amount: '100' }),
      ],
      accountOf,
    )
    expect(t.difference).toBe('0.10')
  })

  it('fills the difference on the short side when an account is picked on an empty line', () => {
    const lines = [line({ accountId: PREPAYMENTS.id, amount: '1250000' }), line({ side: 'debit' })]
    const second = lines[1] as JournalLine
    expect(fillOnPick(lines, second.key, BANK, accountOf)).toEqual({
      side: 'credit',
      amount: '1250000.00',
    })
  })

  it('leaves a typed amount, a balanced journal and a foreign account alone', () => {
    const typed = [line({ accountId: PREPAYMENTS.id, amount: '10' }), line({ amount: '4' })]
    expect(fillOnPick(typed, (typed[1] as JournalLine).key, BANK, accountOf)).toEqual({})
    const balanced = [...insurance(), line({})]
    expect(fillOnPick(balanced, (balanced[2] as JournalLine).key, BANK, accountOf)).toEqual({})
    const foreign = [line({ accountId: PREPAYMENTS.id, amount: '10' }), line({})]
    expect(fillOnPick(foreign, (foreign[1] as JournalLine).key, STERLING, accountOf)).toEqual({})
  })
})

describe('why Send for approval is off', () => {
  it('needs two complete lines, then a balance, then a reason on a control line', () => {
    const one = journal([line({ accountId: PREPAYMENTS.id, amount: '5' }), line({})])
    expect(sendBlock(one, totalsOf(one.lines, accountOf), accountOf)?.message).toBe(
      TOO_FEW_LINES_MESSAGE,
    )
    const off = journal([
      line({ accountId: PREPAYMENTS.id, amount: '1300000' }),
      line({ accountId: BANK.id, side: 'credit', amount: '1250000' }),
    ])
    expect(sendBlock(off, totalsOf(off.lines, accountOf), accountOf)?.message).toBe(
      'Debits and credits differ by ₦50,000.00.',
    )
    const control = journal([
      line({ accountId: PAYABLES.id, amount: '5' }),
      line({ accountId: BANK.id, side: 'credit', amount: '5' }),
    ])
    expect(sendBlock(control, totalsOf(control.lines, accountOf), accountOf)).toEqual({
      message: controlReasonNeededMessage('Trade payables'),
      kind: 'reason',
    })
    const given = { ...control, reason: 'Clearing a duplicate bill' }
    expect(sendBlock(given, totalsOf(given.lines, accountOf), accountOf)).toBeNull()
  })
})

describe('parsing the journal', () => {
  it('sends the typed lines in naira, leaving blank lines out', () => {
    const parsed = parseJournal(journal([...insurance(), line({})]), accountOf)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.input.lines).toEqual([
      { accountId: PREPAYMENTS.id, side: 'debit', amount: '1250000.00' },
      { accountId: BANK.id, side: 'credit', amount: '1250000.00' },
    ])
    expect(parsed.keys).toHaveLength(2)
  })

  it('says what each line needs, under its field', () => {
    const lines = [
      line({ accountId: SITE.id, amount: '5' }),
      line({ accountId: DUE_FROM.id, side: 'credit', amount: '5' }),
      line({ memo: 'no account yet' }),
    ]
    const parsed = parseJournal(journal(lines, { description: '' }), accountOf)
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    const [site, due, third] = lines.map((l) => parsed.problems.lines[l.key])
    expect(site?.projectId).toBe(PROJECT_NEEDED_MESSAGE)
    expect(due?.counterpartyEntityId).toBe(COUNTERPARTY_NEEDED_MESSAGE)
    expect(third).toMatchObject({ accountId: 'Pick the account', amount: 'Enter the amount' })
    expect(parsed.problems.form.description).toBe(
      'Say what the journal is for, like Prepaid site insurance',
    )
  })

  it('asks a foreign line for its rate, source and date', () => {
    const l = line({
      accountId: STERLING.id,
      amount: '12600',
      fx: { rate: '', source: '', date: '' },
    })
    const parsed = parseJournal(journal([l]), accountOf)
    if (parsed.ok) throw new Error('expected problems')
    expect(parsed.problems.lines[l.key]).toMatchObject({
      'fx.rate': 'Enter the rate, like 1960 or 1960.25',
      'fx.source': 'Pick where the rate came from',
      'fx.date': 'Enter the rate date',
    })
  })
})

describe('a retried save', () => {
  it('recognises the draft that holds exactly what was sent', () => {
    const parsed = parseJournal(fromDraft(draft()), accountOf)
    if (!parsed.ok) throw new Error('expected a journal')
    expect(holds(draft(), parsed.input)).toBe(true)
    expect(holds(draft({ description: 'Something else' }), parsed.input)).toBe(false)
    const changed = {
      ...parsed.input,
      lines: parsed.input.lines.map((l) => ({ ...l, amount: '1.00' })),
    }
    expect(holds(draft(), changed)).toBe(false)
  })
})

describe('what Send for approval says it still needs', () => {
  const block = (lines: JournalLine[], patch: Partial<JournalValues> = {}) => {
    const v = journal(lines, patch)
    return sendBlock(v, totalsOf(v.lines, accountOf), accountOf)?.message
  }

  it('asks for an account and amount on two lines when nothing is typed', () => {
    expect(block([line({}), line({})])).toBe('Add an account and amount on two lines.')
  })

  it('names the line that can’t be read yet, a rate typed alone counting as typed', () => {
    const lines = [...insurance(), line({ accountId: SITE.id, amount: '0' })]
    expect(block(lines)).toBe('Line 3 needs an amount.')
    const rateOnly = [
      ...insurance(),
      line({ fx: { rate: '1960', source: '', date: '2026-12-12' } }),
    ]
    expect(block(rateOnly)).toBe('Line 3 needs an account.')
  })

  it('totals only amounts the server takes', () => {
    const t = totalsOf([line({ accountId: PREPAYMENTS.id, amount: '1.005' })], accountOf)
    expect(t.debits).toBe('0.00')
  })
})

describe('what a save leaves out', () => {
  it('drops a company on the other side the account no longer asks for, and a spare reason', () => {
    const lines = [
      line({ accountId: PREPAYMENTS.id, amount: '5', counterpartyEntityId: VICTORIA }),
      line({ accountId: BANK.id, side: 'credit', amount: '5' }),
    ]
    const parsed = parseJournal(journal(lines, { reason: 'Left from a control line' }), accountOf)
    if (!parsed.ok) throw new Error('expected a journal')
    expect(parsed.input.lines[0]).not.toHaveProperty('counterpartyEntityId')
    expect(parsed.input).not.toHaveProperty('reason')
  })
})

describe('a journal that clears money (Not buyer money)', () => {
  const clears = {
    input: { kind: 'statement_line' as const, id: '01900000-0000-7000-8000-000000000101' },
    label: 'Wema Bank ··6789 · ₦150,000.00 · 28 Dec 2026',
    side: 'debit' as const,
    amount: '150000.00',
    currency: 'NGN' as const,
    account: 'Wema Bank ··6789',
    ngn: '150000.00',
  }

  it('starts with the clearing line fixed first and one line of the person’s on the other side', () => {
    const v = newJournal(VICTORIA, '2026-12-28', clears)
    expect(v.lines[0]?.fixed).toMatchObject({ account: 'Wema Bank ··6789', ngn: '150000.00' })
    expect(v.lines[0]).toMatchObject({ side: 'debit', amount: '150000.00' })
    expect(v.lines.filter((l) => !l.fixed).map((l) => l.side)).toEqual(['credit'])
  })

  it('sends only the person’s lines, with problems counted after the fixed one', () => {
    const v = newJournal(VICTORIA, '2026-12-28', clears)
    v.description = 'Vendor refund, Dangote cement'
    const own = v.lines[1]
    if (!own) throw new Error('no own line')
    own.accountId = PAYABLES.id
    own.amount = '150000'
    const parsed = parseJournal(v, accountOf)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
    expect(parsed.input.lines).toHaveLength(1)
    expect(parsed.input.lines[0]).toMatchObject({ accountId: PAYABLES.id, side: 'credit' })
    expect(parsed.keys).toEqual([v.lines[0]?.key, own.key])
  })

  it('balances with the fixed line’s naira counted', () => {
    const v = newJournal(VICTORIA, '2026-12-28', clears)
    const own = v.lines[1]
    if (!own) throw new Error('no own line')
    own.accountId = PAYABLES.id
    own.amount = '150000'
    expect(totalsOf(v.lines, accountOf)).toMatchObject({
      debits: '150000.00',
      credits: '150000.00',
      balanced: true,
    })
  })
})
