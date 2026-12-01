import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const repoRoot = join(import.meta.dirname, '..', '..', '..', '..')

/*
 * One SQL statement against the e2e database, with triggers off, for the states the app itself
 * can't reach in a test run (an import eight days old). Parameters are $1, $2, ... Never used to
 * set up what a service can set up.
 */
const SCRIPT = `
const { Client } = require('pg')
;(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query('set session_replication_role = replica')
  const result = await client.query(process.argv[1], JSON.parse(process.argv[2]))
  console.log(JSON.stringify(result.rows))
  await client.end()
})().catch((e) => { console.error(e); process.exit(1) })
`

export function sql<T = unknown>(query: string, params: unknown[] = []): T[] {
  const output = execFileSync(
    'pnpm',
    ['--filter', '@vento/api', 'exec', 'node', '-e', SCRIPT, query, JSON.stringify(params)],
    { cwd: repoRoot, encoding: 'utf8', env: process.env },
  )
  return JSON.parse(output.trim().split('\n').at(-1) ?? '[]') as T[]
}

/** Makes an imported job older, so its 7-day Undo window has passed (or not). */
export function ageImport(jobId: string, days: number) {
  sql(
    "update import_jobs set imported_at = imported_at - ($2 || ' days')::interval, undo_until = undo_until - ($2 || ' days')::interval, created_at = created_at - ($2 || ' days')::interval where id = $1",
    [jobId, String(days)],
  )
}
