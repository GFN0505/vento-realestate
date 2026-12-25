import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { type AskPage, askPage } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { loadMembership, type ServiceContext } from '@/access/context'
import { ASK_BUDGET_MS, type AskProgress, runQuestion } from '@/ai/ask/ask.service'
import { historyTurnOf } from '@/ai/ask/history'
import { anthropicAskModel } from '@/ai/ask/model/anthropic'
import { type AskModel, AskModelError, NO_USAGE } from '@/ai/ask/model/model'
import { db, pool } from '@/db/client'
import { organizations, users } from '@/db/schema'
import { env } from '@/env'
import { availabilityForOrganization } from '@/platform/snapshot'
import { createMemoryStorage } from '@/storage/memory-driver'

// Ask's eval (plan ask-brick-1 §8; ai-features "Evals before shipping"). Run by hand, never in CI
// (vitest only picks up *.test.ts):
//
//   pnpm db:seed                         # the golden thread, locally
//   cd apps/api && pnpm exec tsx src/ai/evals/ask/run.ts [--model claude-haiku-5-5] [--only id]
//
// It needs ANTHROPIC_API_KEY in the environment (set by the person running it; this script never
// prints it). Questions are answered by the real loop (`runQuestion`: tools, read-only, the same
// prompt) but nothing is stored and no question counts. Each case is graded on its kind, the tool
// parts it used, facts present, text that must never appear, the basis and the links; cost is
// from the metered tokens. Paste the summary into src/ai/evals/RESULTS.md.

/** $ per million tokens, prompts up to 100K (live pricing, 24 Dec 2026). */
const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
}

const evalCase = z.object({
  id: z.string(),
  as: z.string(),
  question: z.string(),
  page: askPage,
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

const say = (line: string) => process.stdout.write(`${line}\n`)

const anyOf = (alternatives: string) => alternatives.toLowerCase().split('|')

async function contextAs(email: string): Promise<ServiceContext> {
  const [user] = await db.select().from(users).where(eq(users.email, email))
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.name, 'Vento Homes Ltd'))
  if (!user || !org)
    throw new Error(`Seed the golden thread first (no ${email} in Vento Homes Ltd)`)
  const membership = await loadMembership(db, user.id, org.id)
  if (!membership) throw new Error(`${email} isn't a member`)
  return {
    db,
    organizationId: membership.organizationId,
    organizationName: membership.organizationName,
    user: { id: user.id, name: user.name, email: user.email },
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(db, membership.organizationId),
    storage: createMemoryStorage(),
  }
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
  links: string[],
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
    if (!anyOf(l).some((a) => links.includes(a))) problems.push(`no ${l} link`)
  return problems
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

async function main() {
  if (!isLocalDatabase(env.DATABASE_URL)) {
    throw new Error('The Ask eval runs only against a local database (DATABASE_URL on localhost)')
  }
  const { values } = parseArgs({
    options: { model: { type: 'string' }, only: { type: 'string' } },
  })
  if (!env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY to run the eval')
  const modelId = values.model ?? env.ASK_VENTO_MODEL
  const base = anthropicAskModel({ apiKey: env.ANTHROPIC_API_KEY, model: modelId })
  const file = JSON.parse(readFileSync(new URL('./questions.json', import.meta.url), 'utf8')) as {
    cases: unknown[]
  }
  const cases = file.cases
    .map((c) => evalCase.parse(c))
    .filter((c) => !values.only || c.id === values.only)
  const price = PRICES[modelId]
  let passed = 0
  let dollars = 0
  const lines: string[] = []
  for (const c of cases) {
    const ctx = await contextAs(c.as)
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
          { question: c.before, page: c.page as AskPage },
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
        { question: c.question, page: c.page as AskPage },
        history,
        new Date(),
        controller.signal,
        progress,
      )
      const r = done.reply
      const text = [r.answer, ...r.suggestions].join(' ')
      problems = grade(
        c,
        r.kind,
        text,
        r.basis,
        r.links.map((l) => l.key),
        used,
      )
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
    dollars += cost
    if (problems.length === 0) passed += 1
    lines.push(
      `| ${c.id} | ${problems.length ? 'fail' : 'pass'} | ${progress.rounds} | ${u.inputTokens} | ${u.cacheReadTokens} | ${u.cacheWriteTokens} | ${u.outputTokens} | $${cost.toFixed(5)} | ${Date.now() - started} ms | ${problems.join('; ')} |`,
    )
  }
  say(
    `\n${modelId}: ${passed}/${cases.length} passed, $${dollars.toFixed(4)} in all, $${(dollars / Math.max(1, cases.length)).toFixed(5)} a question\n`,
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
