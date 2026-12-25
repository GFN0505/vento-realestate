import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// The question text is never shown to the Vento team (spec "How it works" 12, decision 0069): no
// console procedure reads it. As effective-limits' guard: the table is named only where it is
// defined, written and read for the member, and the platform side (console, CLI, operations)
// reaches Ask only through the sweep, which returns counts.

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

const root = join(import.meta.dirname, '..', '..')

// The schema, the member's own store, the platform-wide sweep (writes only) and the factories.
const ALLOWED = new Set([
  'db/schema/ask.ts',
  'ai/ask/store.ts',
  'ai/ask/sweep.ts',
  'test/factories.ts',
])

const QUESTIONS_TABLE = /\bask_questions\b|\baskQuestions\b/

describe('Ask question text: the grep guard', () => {
  it('names the questions table nowhere but the schema, the store and the sweep', () => {
    const readers = sourceFiles(root)
      .filter((path) => QUESTIONS_TABLE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path))
      .filter((path) => !ALLOWED.has(path))
    expect(readers).toEqual([])
  })

  it('lets the platform side (console, CLI, operations) import only the sweep from Ask', () => {
    const platform = join(root, 'platform')
    const imports = sourceFiles(platform).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/from '(@\/ai\/[^']+)'/g)]
        .map((m) => m[1] ?? '')
        .filter((spec) => spec !== '@/ai/ask/sweep')
        .map((spec) => `${relative(root, path)} → ${spec}`),
    )
    expect(imports).toEqual([])
  })

  it('keeps the sweep from selecting question text out', () => {
    const sweep = readFileSync(join(root, 'ai/ask/sweep.ts'), 'utf8')
    expect(sweep).not.toMatch(/\.select\(|returning\(\{[^}]*question/)
  })
})
