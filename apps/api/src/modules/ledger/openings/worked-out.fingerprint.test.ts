import { describe, expect, it } from 'vitest'
import { canonicalOrder, fingerprint, type WorkedOutLine } from './worked-out'

// The fingerprint stored at send and compared by execute (Finance slice 3 plan §2, decision
// 0068): the same for the same figures in any order, different when anything a line says changes.

const A = '01a2a972-4003-7bf0-83ed-13261bcfb280'
const B = '01a2a972-4003-7bf0-83ed-13261bcfb281'
const C = '01a2a972-4003-7bf0-83ed-13261bcfb282'

const held = (more: Partial<WorkedOutLine> = {}): WorkedOutLine => ({
  kind: 'buyer_money_held',
  target: { role: 'contract_liability' },
  side: 'credit',
  ngn: '25500000.00',
  currency: 'NGN',
  amount: '25500000.00',
  fx: null,
  dims: { projectId: A, subscriptionId: B, contactId: C },
  ...more,
})

describe('fingerprint', () => {
  it('is 64 hex characters, the same in any order, and the same on a second call', () => {
    const lines = [held(), held({ ngn: '1.00', amount: '1.00', dims: { projectId: A } })]
    const print = fingerprint(lines)
    expect(print).toMatch(/^[0-9a-f]{64}$/)
    expect(fingerprint([...lines].reverse())).toBe(print)
    expect(fingerprint(lines)).toBe(print)
  })

  it('changes with each thing a line says', () => {
    const base = fingerprint([held()])
    const fx = { rate: '1960.000000', source: 'cbn_official' as const, date: '2026-11-30' }
    const variants: Partial<WorkedOutLine>[] = [
      { ngn: '25500000.01' },
      { amount: '25500000.01' },
      { side: 'debit' },
      { currency: 'GBP', fx },
      { kind: 'buyer_charges_held' },
      { dims: { projectId: A, subscriptionId: C, contactId: B } },
      { dims: { projectId: A, subscriptionId: B } },
      { dims: { projectId: B, subscriptionId: B, contactId: C } },
    ]
    for (const v of variants) expect(fingerprint([held(v)]), JSON.stringify(v)).not.toBe(base)
    const foreign = held({ currency: 'GBP', fx })
    for (const f of [
      { rate: '1960.000001' },
      { source: 'bank' as const },
      { date: '2026-11-29' },
    ]) {
      expect(fingerprint([held({ currency: 'GBP', fx: { ...fx, ...f } })])).not.toBe(
        fingerprint([foreign]),
      )
    }
  })

  it('tells one line from the same line twice, and from none', () => {
    expect(fingerprint([held(), held()])).not.toBe(fingerprint([held()]))
    expect(fingerprint([])).not.toBe(fingerprint([held()]))
    expect(fingerprint([])).toMatch(/^[0-9a-f]{64}$/)
  })

  it('does not confuse a value moving between neighbouring fields', () => {
    const a = held({ dims: { projectId: A, subscriptionId: B } })
    const b = held({ dims: { projectId: A, contactId: B } })
    expect(fingerprint([a])).not.toBe(fingerprint([b]))
  })
})

describe('canonical order', () => {
  it('puts 2200, 2210, 2220 then 2120, and does not change the list it is given', () => {
    const lines = [
      held({ kind: 'goods_not_billed', target: { role: 'grni' } }),
      held({ kind: 'refunds_payable', target: { role: 'refunds_payable' } }),
      held({ kind: 'buyer_charges_held', target: { role: 'buyer_charges_held' } }),
      held(),
    ]
    const before = lines.map((l) => l.kind)
    expect(canonicalOrder(lines).map((l) => l.kind)).toEqual([
      'buyer_money_held',
      'buyer_charges_held',
      'refunds_payable',
      'goods_not_billed',
    ])
    expect(lines.map((l) => l.kind)).toEqual(before)
  })

  it('orders lines of one kind by what they name, not by how they arrived', () => {
    const x = held({ dims: { projectId: A, subscriptionId: A, contactId: C } })
    const y = held({ dims: { projectId: A, subscriptionId: B, contactId: C } })
    expect(canonicalOrder([y, x])).toEqual(canonicalOrder([x, y]))
  })
})
