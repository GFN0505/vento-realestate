import { sql } from 'drizzle-orm'
import { alias, PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { qualified } from './qualified'
import { milestoneEvidence, parcels, projectPhases, projects } from './schema'

// The same casing the app's client uses, so Drizzle's rendering is the reference.
const dialect = new PgDialect({ casing: 'snake_case' })
const render = (fragment: ReturnType<typeof sql>) => dialect.sqlToQuery(fragment).sql

describe('qualified', () => {
  it('prints what Drizzle prints for a column in a multi-table query', () => {
    for (const column of [
      projectPhases.organizationId,
      projectPhases.id,
      projects.plannedHandoverOn,
      parcels.plotSizeSqm,
      milestoneEvidence.milestoneId,
    ]) {
      expect(render(sql`${qualified(column)}`)).toBe(render(sql`${column}`))
    }
  })

  it('refuses an aliased table’s column', () => {
    const p = alias(projects, 'p')
    expect(() => qualified(p.id)).toThrow(/alias/)
  })
})
