import {
  coveredReversalText,
  dueDateText,
  type EntryDetail,
  type EntryLine,
  type EntryRef,
  paystackReversalText,
  postedEarlyForText,
  postedWithReversalText,
  REMOVED_SOURCE_LABEL,
  reversedByText,
  reversesText,
} from '@vento/shared'
import { fromSourceText } from '../journals-words'

/*
 * The entry's sentences (Finance slice 4 plan §2 "Reversal states", §7): each JE named in one is
 * returned beside it, so the page can make it a link.
 */

export type Sentence = { text: string; refs: EntryRef[] }

/** "RCT-0057" out of "Receipt RCT-0057"; the label itself when there's no reference. */
export const referenceOf = (label: string): string => /[A-Z]{2,4}-\d+/.exec(label)?.[0] ?? label

/**
 * What the entry says about reversals, in reading order: reversed by, reverses (with the
 * original's date), posted fresh because the original is in the opening balances, or posted
 * together with its reversal during the catch-up.
 */
export function reversalSentences(e: EntryDetail): Sentence[] {
  const out: Sentence[] = []
  if (e.reversedBy) {
    out.push({
      text: reversedByText(e.reversedBy.number, dueDateText(e.reversedBy.on)),
      refs: [e.reversedBy],
    })
  }
  if (e.reverses) {
    out.push({
      text: reversesText(e.reverses.number, dueDateText(e.reverses.on)),
      refs: [e.reverses],
    })
  }
  if (e.covered) {
    const opening = e.covered.openingEntry
    out.push({
      text: coveredReversalText(
        e.covered.label,
        dueDateText(e.covered.on),
        opening?.number ?? null,
      ),
      refs: opening ? [opening] : [],
    })
  }
  if (e.paystackReversal) {
    const p = e.paystackReversal
    out.push({
      text: paystackReversalText(p.kind, p.receipt.number, p.recorded?.number ?? null),
      refs: p.recorded ? [p.recorded] : [],
    })
  }
  if (e.postedWithReversal) {
    out.push({
      text: postedWithReversalText(e.postedWithReversal.number, referenceOf(e.source.label)),
      refs: [e.postedWithReversal],
    })
  }
  if (e.postedEarlyFor) {
    const kind = e.source.type === 'grn' ? 'grn' : 'receipt'
    out.push({
      text: postedEarlyForText(kind, e.postedEarlyFor.number),
      refs: [e.postedEarlyFor],
    })
  }
  return out
}

/** The header's source line; a removed record says so and nothing more. */
export const sourceLine = (label: string): string =>
  label === REMOVED_SOURCE_LABEL ? label : fromSourceText(label)

/** A sentence cut at each JE it names, for links: ["Reversed by ", ref, " on 9 Jan 2027"]. */
export function splitRefs(s: Sentence): (string | EntryRef)[] {
  if (s.refs.length === 0) return [s.text]
  const byNumber = new Map(s.refs.map((r) => [r.number, r]))
  const pattern = new RegExp(`(${s.refs.map((r) => r.number).join('|')})`)
  return s.text
    .split(pattern)
    .filter((part) => part !== '')
    .map((part) => byNumber.get(part) ?? part)
}

/** A line's details, in the plan's order: project and phase, sale, buyer or vendor, … */
export function lineDetails(line: EntryLine): string[] {
  const out: string[] = []
  if (line.project)
    out.push(line.phase ? `${line.project.name} · ${line.phase}` : line.project.name)
  else if (line.phase) out.push(line.phase)
  if (line.sale) {
    if (line.sale.removed || !line.sale.ref) out.push('Sale removed by import undo')
    else out.push(line.sale.buyer ? `${line.sale.ref} · ${line.sale.buyer}` : line.sale.ref)
  }
  // A sale already names its buyer.
  if (line.contact && !line.sale?.buyer) out.push(line.contact.name ?? 'Contact removed')
  if (line.otherCompany) out.push(line.otherCompany)
  if (line.bankAccount) out.push(line.bankAccount)
  if (line.memo) out.push(line.memo)
  return out
}
