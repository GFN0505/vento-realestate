import { describe, expect, it } from 'vitest'
import { reminderStageOn } from './catalog'
import {
  BANNED_REMINDER_WORDS,
  type ReminderFacts,
  reminderFacts,
  reminderMessage,
} from './reminder-words'

// The reminder's words (Sales slice 7 plan §8): before-due, on-the-day, overdue and diaspora copy
// from the payments spec; never a banned word; a reply asked for only when replies reach the
// developer; the stage windows with their 2-day catch-up.

const TODAY = '2027-02-14'

const base: ReminderFacts = {
  version: 1,
  wording: 'before_due',
  subscriptionNumber: 'SUB-0142',
  unitNumber: 'A-14',
  projectName: 'Victoria Gardens Phase 2',
  companyName: 'Victoria Gardens Dev. Ltd',
  currency: 'NGN',
  rows: [
    {
      id: crypto.randomUUID(),
      label: 'Instalment 2',
      dueOn: TODAY,
      owing: '2479167.00',
      status: 'due',
    },
  ],
  overdue: null,
  account: {
    bankName: 'Wema Bank',
    accountNumber: '0123456789',
    accountName: 'Victoria Gardens Dev. Ltd',
  },
  narration: 'SUB-0142',
}

/** As stored: a row id is a uuid v7. */
const stored: ReminderFacts = {
  ...base,
  rows: base.rows.map((r) => ({ ...r, id: '01900000-0000-7000-8000-000000000001' })),
}

const say = (
  facts: ReminderFacts,
  o: { replies?: boolean; today?: string; company?: string; payUrl?: string } = {},
) =>
  reminderMessage(
    {
      facts,
      buyerName: o.company ?? 'Adaeze Okonkwo',
      buyerKind: o.company ? 'company' : 'individual',
      organizationName: 'Adeyemi Homes',
      replies: o.replies ?? false,
      ...(o.payUrl && { payUrl: o.payUrl }),
    },
    o.today ?? '2027-02-11',
  )

describe('reminderMessage', () => {
  it('says what is due, for which unit, when, and where to pay (the spec’s reminder)', () => {
    const m = say(base)
    expect(m.subject).toBe('Adeyemi Homes: payment due for Unit A-14')
    expect(m.lines.slice(0, 2)).toEqual([
      'Hello Adaeze, instalment 2 of ₦2,479,167.00 for Unit A-14, Victoria Gardens Phase 2 is due on 14 Feb 2027.',
      'Pay to Wema Bank 0123456789 (Victoria Gardens Dev. Ltd), narration SUB-0142.',
    ])
    expect(m.lines).toContain('We will never ask you to pay into a new account by email.')
  })

  it('from B1: the amount to send, the bank account and the reference, then the own account', () => {
    const own = { bankName: 'Test Bank', accountNumber: '9930000737', accountName: 'VENTO/ADAEZE' }
    const b1 = { ...stored, reference: 'SUB0142G', amountToSend: '2479167.00', own }
    expect(reminderFacts.parse(b1)).toEqual(b1)
    expect(say(b1).lines.slice(1, 3)).toEqual([
      'Pay ₦2,479,167.00 to Wema Bank 0123456789 (Victoria Gardens Dev. Ltd). Payment reference: SUB0142G.',
      'Or use your own account for payments: Test Bank · 9930000737 · VENTO/ADAEZE. Transfers to it are matched to you. Paystack, our payment processor, holds your name, email and phone to run this account.',
    ])
    // A company with no bank account in the plan's currency still says details will follow.
    expect(say({ ...b1, account: null, own: undefined }).lines[1]).toBe(
      'Payment details will follow from our finance team.',
    )
  })

  it('keeps a reminder stored before B1 in its own words', () => {
    expect(reminderFacts.parse(stored)).toEqual(stored)
    expect(say(stored).lines[1]).toBe(
      'Pay to Wema Bank 0123456789 (Victoria Gardens Dev. Ltd), narration SUB-0142.',
    )
  })

  it('adds the card payment link after the account, only when the reminder offered one', () => {
    const url = 'https://realestate.ventoerp.com/pay/Xk3abcdefghijklmnopqrs'
    expect(say({ ...base, payLink: true }, { payUrl: url }).lines[2]).toBe(`Or pay by card: ${url}`)
    const overdue = say(
      {
        ...base,
        payLink: true,
        overdue: { amount: '2479167.00', since: '2027-01-14' },
        rows: [{ ...(base.rows[0] as ReminderFacts['rows'][number]), status: 'overdue' }],
      },
      { payUrl: url },
    )
    expect(overdue.lines[2]).toBe(`Or pay by card: ${url}`)
    expect(say(base).lines.join(' ')).not.toContain('pay by card')
    // Offered, but the link can't be read now: no line, never a broken address.
    expect(say({ ...base, payLink: true }).lines.join(' ')).not.toContain('pay by card')
    // An address without the stored fact is not printed either.
    expect(say(base, { payUrl: url }).lines.join(' ')).not.toContain('pay by card')
  })

  it('says "pay online" when the reminder was planned with the payment page (B2)', () => {
    const url = 'https://realestate.ventoerp.com/pay/Xk3abcdefghijklmnopqrs'
    const online = say({ ...base, payLink: true, payPage: true }, { payUrl: url })
    expect(online.lines[2]).toBe(`Or pay online: ${url}`)
    expect(online.lines.join(' ')).not.toContain('pay by card')
    // Facts planned before the page (no payPage) keep their card words, whatever the flag is now.
    expect(say({ ...base, payLink: true }, { payUrl: url }).lines[2]).toBe(`Or pay by card: ${url}`)
    // payPage without a link offered prints nothing.
    expect(say({ ...base, payPage: true }, { payUrl: url }).lines.join(' ')).not.toContain('online')
    expect(reminderFacts.safeParse({ ...base, payPage: false }).success).toBe(false)
  })

  it('stores only that a link was offered, never its address', () => {
    const stored = {
      ...base,
      rows: [
        {
          ...(base.rows[0] as ReminderFacts['rows'][number]),
          id: '0193a0e0-0000-7000-8000-000000000001',
        },
      ],
    }
    expect(reminderFacts.safeParse({ ...stored, payUrl: 'https://x.example/pay/t' }).success).toBe(
      false,
    )
    expect(reminderFacts.safeParse({ ...stored, payLink: true }).success).toBe(true)
  })

  it('greets a company buyer by its full name', () => {
    expect(say(base, { company: 'Ebube Holdings Ltd' }).lines[0]).toMatch(
      /^Hello Ebube Holdings Ltd, instalment 2 of/,
    )
  })

  it('says “today” on the due day', () => {
    expect(say(base, { today: TODAY }).lines[0]).toContain('is due today, 14 Feb 2027.')
  })

  it('leads with what is overdue, and asks for a reply only when replies reach the developer', () => {
    const overdue: ReminderFacts = {
      ...base,
      wording: 'overdue',
      rows: [
        {
          ...base.rows[0],
          dueOn: '2026-10-01',
          owing: '12600000.00',
          status: 'overdue',
        } as ReminderFacts['rows'][0],
      ],
      overdue: { amount: '12600000.00', since: '2026-10-01' },
    }
    const quiet = say(overdue)
    expect(quiet.subject).toBe('Adeyemi Homes: payment reminder for Unit A-14')
    expect(quiet.lines[0]).toBe(
      'Hello Adaeze, ₦12,600,000.00 for Unit A-14, Victoria Gardens Phase 2 is overdue since 1 Oct 2026.',
    )
    expect(quiet.lines.join(' ')).not.toMatch(/reply/i)
    const replies = say(overdue, { replies: true })
    expect(replies.lines).toContain(
      'Please pay at your earliest convenience or reply to discuss a plan.',
    )
    expect(replies.lines).toContain('Already paid? Reply with the transfer reference.')
  })

  it('writes to a buyer abroad in the plan’s currency, by foreign transfer', () => {
    const m = say({
      ...base,
      currency: 'GBP',
      rows: [
        { ...(base.rows[0] as ReminderFacts['rows'][0]), label: 'Instalment 3', owing: '2450.00' },
      ],
      account: {
        bankName: 'Access Bank GBP',
        accountNumber: '1234567890',
        accountName: 'Parkview Residences SPV Ltd',
      },
    })
    expect(m.lines.slice(0, 2)).toEqual([
      'Hello Adaeze, instalment 3 of £2,450.00 for Unit A-14, Victoria Gardens Phase 2 is due on 14 Feb 2027.',
      'Pay by foreign transfer to Access Bank GBP 1234567890 (Parkview Residences SPV Ltd), narration SUB-0142.',
    ])
  })

  it('says details will follow when the company has no account for the currency', () => {
    expect(say({ ...base, account: null }).lines[1]).toBe(
      'Payment details will follow from our finance team.',
    )
  })

  it('never uses a banned word, in any wording', () => {
    const all = [say(base), say(base, { replies: true, today: TODAY })]
    for (const m of all) {
      const text = [m.subject, ...m.lines].join('\n').toLowerCase()
      for (const word of BANNED_REMINDER_WORDS) expect(text).not.toContain(word)
    }
  })
})

describe('reminderStageOn', () => {
  it('reaches each stage on its day and for 2 days after, and nothing between', () => {
    const at = (days: number[]) => days.map(reminderStageOn)
    expect(at([-4, -3, -1, 0, 2, 3, 6, 7, 9, 10, 29, 30, 32, 33])).toEqual([
      null,
      'before_3',
      'before_3',
      'due_day',
      'due_day',
      null,
      null,
      'after_7',
      'after_7',
      null,
      null,
      'after_30',
      'after_30',
      null,
    ])
  })
})
