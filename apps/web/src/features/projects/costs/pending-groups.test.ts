import type { BoqPendingChange } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { costId } from './boq.fixture'
import { groupPending } from './pending-groups'

const SUPER = costId(103)
const ROOF = costId(104)

function change(n: number, overrides: Partial<BoqPendingChange>): BoqPendingChange {
  return {
    requestId: costId(900 + n),
    kind: 'add',
    description: `Change ${n}`,
    phaseId: SUPER,
    itemId: null,
    jobId: null,
    amount: '1000.00',
    delta: '1000.00',
    line: null,
    waitingOn: 'Olumide Bankole',
    mine: false,
    ...overrides,
  }
}

describe('where waiting BoQ changes show', () => {
  const items = [{ id: costId(500), phaseId: SUPER }]

  it('puts edits on their row, adds under their phase, and the rest above the table', () => {
    const edit = change(1, { kind: 'edit', itemId: costId(500) })
    const add = change(2, {})
    const elsewhere = change(3, { kind: 'remove', itemId: costId(777) })
    const roofAdd = change(4, { phaseId: ROOF })
    const imported = change(5, { kind: 'import', phaseId: null, jobId: costId(800) })

    const groups = groupPending([edit, add, elsewhere, roofAdd, imported], items, undefined)

    expect(groups.byItem.get(costId(500))).toBe(edit)
    expect(groups.byPhase.get(SUPER)).toEqual([add, elsewhere])
    expect(groups.loose).toEqual([roofAdd, imported])
  })

  it('under a phase chip, shows only that phase’s changes', () => {
    const groups = groupPending(
      [change(1, {}), change(2, { phaseId: ROOF }), change(3, { kind: 'import', phaseId: null })],
      items,
      SUPER,
    )

    expect(groups.byPhase.get(SUPER)).toHaveLength(1)
    expect(groups.loose).toEqual([])
  })
})
