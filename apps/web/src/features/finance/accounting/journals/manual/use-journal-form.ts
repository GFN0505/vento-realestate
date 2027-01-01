import { MAX_JOURNAL_LINES } from '@vento/shared'
import { useState } from 'react'
import type { LineAccount } from '../../lines/line-accounts'
import type { LineValues } from '../../lines/line-values'
import { fillOnPick } from './journal-balance'
import {
  fingerprint,
  type JournalLine,
  type JournalProblems,
  type JournalValues,
  NO_PROBLEMS,
  newLine,
} from './journal-values'

/** A removed line, kept where it was until Undo or the next change; `id` is per removal. */
export type Removed = { id: number; line: JournalLine; index: number; label: string | null }

let removals = 0

const FX_KEYS = ['fx.rate', 'fx.source', 'fx.date']
/** Fields behind a line's Details: a problem there opens them. */
const DETAIL_FIELDS = ['projectId', 'counterpartyEntityId', 'memo']

/** The problem keys an edit clears: a changed field's own, and the rate's three together. */
const touched = (patch: object) => Object.keys(patch).flatMap((k) => (k === 'fx' ? FX_KEYS : [k]))

function without(problems: Record<string, string> | undefined, keys: readonly string[]) {
  return Object.fromEntries(Object.entries(problems ?? {}).filter(([k]) => !keys.includes(k)))
}

/** Keys of lines with a problem behind their Details. */
const detailKeys = (p: JournalProblems) =>
  Object.entries(p.lines)
    .filter(([, fields]) => DETAIL_FIELDS.some((f) => fields[f]))
    .map(([key]) => key)

/** The lines with their Details open where a problem sits behind them. */
function withDetails(v: JournalValues, p: JournalProblems): JournalValues {
  const open = detailKeys(p)
  if (open.length === 0) return v
  return { ...v, lines: v.lines.map((l) => (open.includes(l.key) ? { ...l, details: true } : l)) }
}

/**
 * The journal as typed: its fields, its lines (add, remove with Undo in place, pick an account
 * and fill the difference), the problems under each field, and whether anything is unsaved.
 */
export function useJournalForm(
  initial: JournalValues,
  accountOf: (id: string) => LineAccount | undefined,
  /** A saved draft's problems (an account archived since): shown from the start. */
  initialProblems: JournalProblems = NO_PROBLEMS,
) {
  const [values, setValues] = useState(() => withDetails(initial, initialProblems))
  const [saved, setSaved] = useState(() => fingerprint(initial))
  const [problems, setProblems] = useState<JournalProblems>(initialProblems)
  const [removed, setRemoved] = useState<Removed | null>(null)

  const clearLine = (key: string, keys: readonly string[]) =>
    setProblems((p) => ({ ...p, lines: { ...p.lines, [key]: without(p.lines[key], keys) } }))

  function setField(patch: Partial<Omit<JournalValues, 'lines'>>) {
    setValues((v) => {
      // The rate date follows the journal's date until someone picks another.
      const moved = patch.entryOn !== undefined && patch.entryOn !== v.entryOn
      const lines = moved
        ? v.lines.map((l) =>
            l.fx.date === v.entryOn ? { ...l, fx: { ...l.fx, date: patch.entryOn ?? '' } } : l,
          )
        : v.lines
      return { ...v, ...patch, lines }
    })
    setProblems((p) => ({ ...p, form: without(p.form, touched(patch)) }))
  }

  function setLine(
    key: string,
    patch: Partial<LineValues> & { details?: boolean; fixed?: JournalLine['fixed'] },
  ) {
    setValues((v) => ({
      ...v,
      lines: v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }))
    clearLine(key, touched(patch))
    // An amount on another side changes the balance, not a reason: the foot says it.
  }

  /** A picked account: its details open when it needs one, and the difference fills in. */
  function pickAccount(key: string, accountId: string) {
    const account = accountOf(accountId)
    setValues((v) => {
      const fill = fillOnPick(v.lines, key, account, accountOf)
      const needs = Boolean(account?.needsProject || account?.intercompany)
      return {
        ...v,
        lines: v.lines.map((l) =>
          l.key === key ? { ...l, accountId, ...fill, details: l.details || needs } : l,
        ),
      }
    })
    clearLine(key, ['accountId', 'amount', ...FX_KEYS])
  }

  /** A new line after `afterKey` (or at the end), on the side the balance is short. */
  function addLine(afterKey?: string): string | null {
    if (values.lines.length >= MAX_JOURNAL_LINES) return null
    const last = values.lines.at(-1)
    const line = newLine(values.entryOn, last?.side === 'debit' ? 'credit' : 'debit')
    setValues((v) => {
      const at = afterKey ? v.lines.findIndex((l) => l.key === afterKey) + 1 : v.lines.length
      const lines = [...v.lines]
      lines.splice(at > 0 ? at : v.lines.length, 0, line)
      return { ...v, lines }
    })
    return line.key
  }

  function removeLine(key: string, label: string | null) {
    const index = values.lines.findIndex((l) => l.key === key)
    const line = values.lines[index]
    if (!line || line.fixed || values.lines.filter((l) => !l.fixed).length <= 1) return
    removals += 1
    setRemoved({ id: removals, line, index, label })
    setValues((v) => ({ ...v, lines: v.lines.filter((l) => l.key !== key) }))
  }

  function undoRemove() {
    if (!removed) return
    setValues((v) => {
      const lines = [...v.lines]
      lines.splice(Math.min(removed.index, lines.length), 0, removed.line)
      return { ...v, lines }
    })
    setRemoved(null)
  }

  /** Another company before the first save: what was picked on the lines belongs to the old one. */
  function changeCompany(entityId: string) {
    setValues((v) => ({
      ...v,
      entityId,
      lines: v.lines.map((l) => ({ ...l, accountId: '', projectId: '', counterpartyEntityId: '' })),
    }))
    setProblems(NO_PROBLEMS)
    setRemoved(null)
  }

  /** Problems under their fields, a line's Details opened where one sits behind them. */
  function showProblems(next: JournalProblems) {
    setProblems(next)
    if (detailKeys(next).length > 0) setValues((v) => withDetails(v, next))
  }

  /** The server's copy: what's on screen now counts as saved. */
  function reset(next: JournalValues, nextProblems: JournalProblems = NO_PROBLEMS) {
    setValues(next)
    setSaved(fingerprint(next))
    setRemoved(null)
    showProblems(nextProblems)
  }

  return {
    values,
    problems,
    showProblems,
    removed,
    dismissRemoved: () => setRemoved(null),
    dirty: fingerprint(values) !== saved,
    markSaved: (v: JournalValues) => setSaved(fingerprint(v)),
    setField,
    setLine,
    pickAccount,
    addLine,
    removeLine,
    undoRemove,
    changeCompany,
    reset,
  }
}

export type JournalForm = ReturnType<typeof useJournalForm>
