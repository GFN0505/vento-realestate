import { Decimal, type WhtCategory } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import type { Payee } from './pay-facts'
import { whtFor } from './wht'
import { previewFromWorked } from './wht-preview'

// The WHT engine with made-up facts (no bill, no vendor rows): the rules are the seeded ones
// (0108, 0111), so a test names the day and the vendor and reads what the rules give.

export type FakeVendor = {
  resident: boolean
  /** A tax ID on file (company TIN or a person's sealed number). */
  taxId: boolean
  kind?: Payee['kind']
  state?: Payee['state']
  smallDeclared?: boolean
}

export type FakeLine = { position: number; whtCategory: WhtCategory; amount: string }

export function payeeOf(v: FakeVendor): Payee {
  return {
    name: 'BUA Cement',
    kind: v.kind ?? 'company',
    resident: v.resident,
    state: v.state ?? null,
    hasTaxId: v.taxId,
    last4: v.taxId ? '0001' : null,
    smallDeclared: v.smallDeclared ?? false,
  }
}

export function engineLines(lines: readonly FakeLine[]) {
  return lines.map((l) => ({
    id: `0190a000-0000-7000-8000-${String(l.position).padStart(12, '0')}`,
    position: l.position,
    description: `Line ${l.position}`,
    category: l.whtCategory,
    amount: l.amount,
    basesBefore: '0.00',
  }))
}

/** The engine on the whole of `lines`, paid in full on `day`. */
export async function engineOn(
  tx: DbOrTx,
  vendor: FakeVendor,
  lines: readonly FakeLine[],
  day: string,
  more: { payerSmall?: boolean; monthBefore?: string; settle?: string } = {},
) {
  const all = lines.reduce((t, l) => t.plus(l.amount), new Decimal(0)).toFixed(2)
  const settle = more.settle ?? all
  return whtFor(tx, {
    lines: engineLines(lines),
    total: all,
    settle,
    settlesRest: settle === all,
    paidOn: day,
    payee: payeeOf(vendor),
    payer: { name: 'Victoria Gardens Dev. Ltd', small: more.payerSmall ?? false },
    monthBefore: more.monthBefore ?? '0.00',
  })
}

/** The bill page's preview of the same. */
export async function previewOn(
  tx: DbOrTx,
  vendor: FakeVendor,
  lines: readonly FakeLine[],
  day: string,
) {
  return previewFromWorked(await engineOn(tx, vendor, lines, day), day)
}
