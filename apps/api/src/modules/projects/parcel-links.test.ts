import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Land imports parcel-links.ts (plan §13 risk 12): it must import only the schema, so Land and
// Projects never import each other's services in a cycle.

describe('parcel-links', () => {
  it('imports only the schema, types and drizzle', () => {
    const source = readFileSync(new URL('./parcel-links.ts', import.meta.url), 'utf8')
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])
    expect(imports.sort()).toEqual(['@/db/client', '@/db/schema', '@vento/shared', 'drizzle-orm'])
  })
})
