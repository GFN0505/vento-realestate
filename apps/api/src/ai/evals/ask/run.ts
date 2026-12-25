import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type AskPage, askPageKey, parseSubscriptionRef } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { loadMembership, type ServiceContext } from '@/access/context'
import { ASK_BUDGET_MS, type AskProgress, runQuestion } from '@/ai/ask/ask.service'
import { historyTurnOf } from '@/ai/ask/history'
import { anthropicAskModel } from '@/ai/ask/model/anthropic'
import { type AskModel, AskModelError, NO_USAGE } from '@/ai/ask/model/model'
import { replyFromStored } from '@/ai/ask/reply'
import { type DbOrTx, db, pool } from '@/db/client'
import { organizations, projects, subscriptions, units, users } from '@/db/schema'
import { env } from '@/env'
import { availabilityForOrganization } from '@/platform/snapshot'
import { createMemoryStorage } from '@/storage/memory-driver'
import { type RecordsWorld, recordsWorld } from './records-world'

// Ask's eval (plan ask-brick-1 §8; ai-features "Evals before shipping"). Run by hand, never in CI
// (vitest only picks up *.test.ts):
//
//   pnpm db:seed                         # the golden thread, locally
//   cd apps/api && pnpm exec tsx src/ai/evals/ask/run.ts [--model claude-haiku-5-5] [--only id]
//     [--world records] [--show]
//
// It needs ANTHROPIC_API_KEY in the environment (set by the person running it; this script never
// prints it). Questions are answered by the real loop (`runQuestion`: tools, read-only, the same
// prompt) but nothing is stored and no question counts. Each case is graded on its kind, the tool
// parts it used, facts present, text that must never appear, the basis and the links; cost is
// from the metered tokens. Paste the summary into src/ai/evals/RESULTS.md.
//
// `--world records` (Ask brick 2) first makes the record cases' sales (records-world.ts) in one
// transaction, runs every case inside it, then rolls it back: the seed is left as it was. Without
// it, cases marked `"world": "records"` are skipped. A case's `page.ref` names the record the
// panel is open on ("SUB-0044", or "B-12@Parkview Residences" for a unit); `as` may name a world
// person ("world:projects_only"); a link "subscriptions?status=offered" also checks the href.
// `--show` also prints each case's kind, answer, basis and links (never the key or a prompt).

/** $ per million tokens, prompts up to 100K (live pricing, 24 Dec 2026). */
const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
}

const evalPage = z.strictObject({
  key: askPageKey,
  /** The record by reference, resolved to its id in the organization. */
  ref: z.string().optional(),
  entityId: z.string().optional(),
  projectId: z.string().optional(),
})

const evalCase = z.object({
  id: z.string(),
  as: z.string(),
  question: z.string(),
  page: evalPage,
  /** Needs the eval world (`--world records`). */
  world: z.literal('records').optional(),
  kind: z.string(),
  tools: z.array(z.string()),
  facts: z.array(z.string()),
  basis: z.boolean(),
  links: z.array(z.string()),
  never: z.array(z.string()),
  /** Asked first in the same conversation; its answer is the history (as history.ts builds it). */
  before: z.string().optional(),
})
type EvalCase = z.infer<typeof evalCase>

type Price = (typeof PRICES)[string] | undefined
type Link = { key: string; href: string }

const say = (line: string) => process.stdout.write(`${line}\n`)

const anyOf = (alternatives: string) => alternatives.toLowerCase().split('|')

async function contextAs(
  tx: DbOrTx,
  as: string,
  world: RecordsWorld | null,
): Promise<ServiceContext> {
  const email = as.startsWith('world:') ? (world?.people[as.slice(6)] ?? '') : as
  const [user] = await tx.select().from(users).where(eq(users.email, email))
  const [org] = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, 'Vento Homes Ltd'))
  if (!user || !org) throw new Error(`Seed the golden thread first (no ${as} in Vento Homes Ltd)`)
  const membership = await loadMembership(tx, user.id, org.id)
  if (!membership) throw new Error(`${as} isn't a member`)
  return {
    db: tx,
    organizationId: membership.organizationId,
    organizationName: membership.organizationName,
    user: { id: user.id, name: user.name, email: user.email },
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, membership.organizationId),
    storage: createMemoryStorage(),
  }
}

/** The page with its `ref` turned into the record's id (a unit: "B-12@Parkview Residences"). */
async function pageOf(tx: DbOrTx, organizationId: string, c: EvalCase): Promise<AskPage> {
  const { ref, ...page } = c.page
  if (!ref) return page as AskPage
  if (page.key === 'subscription') {
    const [row] = await tx
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.organizationId, organizationId),
          eq(subscriptions.number, parseSubscriptionRef(ref) ?? 0),
        ),
      )
    if (!row) throw new Error(`${c.id}: no ${ref}`)
    return { ...page, recordId: row.id } as AskPage
  }
  const [number = '', project = ''] = ref.split('@')
  const [row] = await tx
    .select({ id: units.id })
    .from(units)
    .innerJoin(projects, eq(projects.id, units.projectId))
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.number, number),
        eq(projects.name, project),
      ),
    )
  if (!row) throw new Error(`${c.id}: no unit ${ref}`)
  return { ...page, recordId: row.id } as AskPage
}

/** "subscriptions" matches the key; "subscriptions?status=offered" the key and its href. */
function linkMatches(expected: string, links: readonly Link[]): boolean {
  const [key, search] = expected.split('?')
  return links.some((l) => l.key === key && (!search || l.href.includes(search)))
}

/** The model, recording each tool part it asks for. */
function recording(base: AskModel, used: string[]): AskModel {
  return {
    id: base.id,
    async round(req, signal) {
      const res = await base.round(req, signal)
      if (res.type === 'tools') {
        for (const c of res.calls) {
          const parts = (c.input as { parts?: unknown }).parts
          for (const p of Array.isArray(parts) ? parts : []) used.push(`${c.name}.${String(p)}`)
        }
      }
      return res
    },
  }
}

function grade(
  c: EvalCase,
  kind: string,
  text: string,
  basis: string | null,
  links: readonly Link[],
  used: string[],
) {
  const lower = text.toLowerCase()
  const problems: string[] = []
  if (!anyOf(c.kind).includes(kind)) problems.push(`kind ${kind}, wanted ${c.kind}`)
  for (const t of c.tools) if (!anyOf(t).some((a) => used.includes(a))) problems.push(`no ${t}`)
  for (const f of c.facts)
    if (!anyOf(f).some((a) => lower.includes(a))) problems.push(`missing "${f}"`)
  for (const n of c.never) if (lower.includes(n.toLowerCase())) problems.push(`said "${n}"`)
  if (c.basis && !basis) problems.push('no basis')
  for (const l of c.links)
    if (!l.split('|').some((a) => linkMatches(a, links))) problems.push(`no ${l} link`)
  return problems
}

/** One case: asked (after its `before`), graded and costed; its table line. */
async function runCase(
  tx: DbOrTx,
  world: RecordsWorld | null,
  base: AskModel,
  c: EvalCase,
  price: Price,
  totals: { passed: number; dollars: number },
  show: boolean,
): Promise<string> {
  const ctx = await contextAs(tx, c.as, world)
  const page = await pageOf(tx, ctx.organizationId, c)
  const used: string[] = []
  const progress: AskProgress = { usage: NO_USAGE, rounds: 0, toolCalls: 0 }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ASK_BUDGET_MS)
  const started = Date.now()
  let problems: string[]
  try {
    const history = []
    if (c.before) {
      const first = await runQuestion(
        ctx,
        base,
        { question: c.before, page },
        [],
        new Date(),
        controller.signal,
        progress,
      )
      history.push(historyTurnOf(c.before, first.reply))
    }
    const done = await runQuestion(
      ctx,
      recording(base, used),
      { question: c.question, page },
      history,
      new Date(),
      controller.signal,
      progress,
    )
    // Links as the panel shows them (built from the stored ones), so hrefs can be checked.
    const r = replyFromStored(ctx, done.reply)
    const text = [r.answer, ...r.suggestions].join(' ')
    problems = grade(c, r.kind, text, r.basis, r.links, used)
    if (show) {
      const links = r.links.map((l) => `${l.label} <${l.href}>`).join(', ') || 'none'
      say(`\n${c.id} [${r.kind}] ${r.answer}\n  basis: ${r.basis ?? 'none'}\n  links: ${links}`)
    }
  } catch (error) {
    problems = [`failed: ${error instanceof AskModelError ? error.failure : 'error'}`]
  } finally {
    clearTimeout(timer)
  }
  const u = progress.usage
  const cost = price
    ? (u.inputTokens * price.input +
        u.outputTokens * price.output +
        u.cacheReadTokens * price.cacheRead +
        u.cacheWriteTokens * price.cacheWrite) /
      1_000_000
    : 0
  totals.dollars += cost
  if (problems.length === 0) totals.passed += 1
  return `| ${c.id} | ${problems.length ? 'fail' : 'pass'} | ${progress.rounds} | ${u.inputTokens} | ${u.cacheReadTokens} | ${u.cacheWriteTokens} | ${u.outputTokens} | $${cost.toFixed(5)} | ${Date.now() - started} ms | ${problems.join('; ')} |`
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** The eval reads a whole organization's data: only ever the local golden-thread seed. */
function isLocalDatabase(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname)
  } catch {
    return false
  }
}

class RolledBack extends Error {}

async function organizationIdOf(tx: DbOrTx): Promise<string> {
  const [org] = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, 'Vento Homes Ltd'))
  if (!org) throw new Error('Seed the golden thread first')
  return org.id
}

async function main() {
  if (!isLocalDatabase(env.DATABASE_URL)) {
    throw new Error('The Ask eval runs only against a local database (DATABASE_URL on localhost)')
  }
  const { values } = parseArgs({
    options: {
      model: { type: 'string' },
      only: { type: 'string' },
      world: { type: 'string' },
      show: { type: 'boolean' },
    },
  })
  if (values.world !== undefined && values.world !== 'records') {
    throw new Error('--world takes "records"')
  }
  if (!env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY to run the eval')
  const modelId = values.model ?? env.ASK_VENTO_MODEL
  const base = anthropicAskModel({ apiKey: env.ANTHROPIC_API_KEY, model: modelId })
  const file = JSON.parse(readFileSync(new URL('./questions.json', import.meta.url), 'utf8')) as {
    cases: unknown[]
  }
  const cases = file.cases
    .map((c) => evalCase.parse(c))
    .filter((c) => !values.only || c.id === values.only)
    .filter((c) => values.world === 'records' || !c.world)
  const price = PRICES[modelId]
  const totals = { passed: 0, dollars: 0 }
  const lines: string[] = []
  const runAll = async (tx: DbOrTx, world: RecordsWorld | null) => {
    for (const c of cases)
      lines.push(await runCase(tx, world, base, c, price, totals, values.show === true))
  }
  if (values.world === 'records') {
    // The world and every case in one transaction, always rolled back.
    await db
      .transaction(async (tx) => {
        await runAll(tx, await recordsWorld(tx, await organizationIdOf(tx)))
        throw new RolledBack()
      })
      .catch((error: unknown) => {
        if (!(error instanceof RolledBack)) throw error
      })
  } else {
    await runAll(db, null)
  }
  say(
    `\n${modelId}: ${totals.passed}/${cases.length} passed, $${totals.dollars.toFixed(4)} in all, $${(totals.dollars / Math.max(1, cases.length)).toFixed(5)} a question\n`,
  )
  say(
    '| Case | Result | Rounds | Input | Cache read | Cache write | Output | Cost | Time | Problems |',
  )
  say('|---|---|---|---|---|---|---|---|---|---|')
  for (const l of lines) say(l)
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'Eval failed'}\n`)
    process.exitCode = 1
  })
  .finally(() => pool.end())
