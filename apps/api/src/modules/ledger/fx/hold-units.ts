import { REVALUATION_CHANGED_MESSAGE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'
import { uuidList } from '../views/rows'
import type { Unit } from './units'

// The run's rows before the books row (Finance slice 7 plan §5 "Post"; holdBooks' lock order:
// company lock → project → buyer → sale → books_settings). A refunds payable unit's input and
// posted line name its project (foreign keys take KEY SHARE on it) and its buyer and sale
// (journal_lines_valid takes KEY SHARE on them). Taken after the books row FOR UPDATE, those
// could deadlock with a goods receipt, an ending or a register Undo (project FOR UPDATE, then
// the sale, then the books) or a receipt (the sale FOR UPDATE, then the books). So the run reads
// its units once unlocked, takes their projects, buyers and sales FOR KEY SHARE in id order, and
// only then the books row; `assertHeld` refuses a re-read that names a row not taken.

type Ids = { projects: Set<string>; contacts: Set<string>; sales: Set<string> }

const ids = (units: readonly Unit[], pick: (u: Unit) => string | null) =>
  [...new Set(units.map(pick).filter((v): v is string => v !== null))].sort()

async function keyShare(
  tx: DbOrTx,
  table: 'projects' | 'contacts' | 'subscriptions',
  org: string,
  list: string[],
) {
  if (list.length === 0) return
  await tx.execute(sql`select 1 from ${sql.raw(table)}
    where organization_id = ${org} and id in (${uuidList(list)}) order by id for key share`)
}

/** Takes the units' projects, then buyers, then sales FOR KEY SHARE, each in id order. */
export async function holdUnitRows(tx: DbOrTx, org: string, units: readonly Unit[]): Promise<Ids> {
  const projects = ids(units, (u) => u.projectId)
  const contacts = ids(units, (u) => u.contactId)
  const sales = ids(units, (u) => u.subscriptionId)
  await keyShare(tx, 'projects', org, projects)
  await keyShare(tx, 'contacts', org, contacts)
  await keyShare(tx, 'subscriptions', org, sales)
  return { projects: new Set(projects), contacts: new Set(contacts), sales: new Set(sales) }
}

/** A unit appeared (a sale's first foreign refund) since the rows were taken: run it again. */
export function assertHeld(held: Ids, units: readonly Unit[]): void {
  const missing = (id: string | null, set: Set<string>) => id !== null && !set.has(id)
  const stray = units.some(
    (u) =>
      missing(u.projectId, held.projects) ||
      missing(u.contactId, held.contacts) ||
      missing(u.subscriptionId, held.sales),
  )
  if (stray) throw conflict('revaluation_changed', REVALUATION_CHANGED_MESSAGE)
}
