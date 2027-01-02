import { FEATURE_KEYS, featureLabel, prerequisitesOf } from '@vento/shared'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { runQueries } from '@/db/run-queries'
import { organizationOverrides, organizations, platformAuditEvents } from '@/db/schema'
import { formatDate } from '@/lib/format'
import { isLive, stageOf } from '../availability'
import { resolveOrganization } from '../operations/common'
import { previewSwitch, setSwitch } from '../operations/paystack-switches'
import {
  allOrganizationPlans,
  holders,
  previewGroup,
  previewReleaseOverride,
  previewStage,
  setReleaseGroup,
  setReleaseOverride,
  setStage,
  unknownKeysInData,
} from '../operations/release'
import { PlatformError } from '../platform-error'
import { loadSnapshot } from '../snapshot'
import {
  authorise,
  type CommandDeps,
  confirm,
  featureArg,
  groupArg,
  onOffClear,
  type Parsed,
  stageArg,
} from './context'

export const FLAGS_HELP = `Usage: pnpm flags <command>
  list                                   every flag: stage, who has it, plans
  show <flag>                            stage, prerequisites, plans, organizations, overrides, history
  stage <flag> <off|internal|pilot|on>   release stage for everyone
  group <organization> <standard|pilot|internal>
  override <organization> <flag> <on|off|clear> [--until YYYY-MM-DD]
  paystack all <off|on> [--words "…"]   all Paystack for every company (off needs the words
                                         companies' Paystack cards show)
Make changes in the Vento Real Estate console. If it's down, changes need --break-glass, --reason "…" and
--by <super-admin email> (the other super-admins are emailed); --yes skips the question.`

async function list(deps: CommandDeps): Promise<void> {
  const now = deps.now()
  const [snapshot, orgs] = await runQueries(deps.db, [
    () => loadSnapshot(deps.db, { now }),
    () => allOrganizationPlans(deps.db),
  ])
  deps.io.print('Flag                              Stage     Orgs  Plans')
  for (const key of FEATURE_KEYS) {
    const plans = snapshot.latestPlans.filter((p) => p.features.has(key)).map((p) => p.planName)
    deps.io.print(
      `${key.padEnd(34)}${stageOf(snapshot, key).padEnd(10)}${String(holders(snapshot, orgs, key, now).length).padStart(4)}  ${plans.join(', ') || '–'}`,
    )
  }
  const stale = await unknownKeysInData(deps.db)
  if (stale.length)
    deps.io.print(`Keys in data the code no longer has (ignored): ${stale.join(', ')}`)
}

async function show(deps: CommandDeps, parsed: Parsed): Promise<void> {
  const key = featureArg(parsed.positionals[1])
  const now = deps.now()
  const [snapshot, orgs] = await runQueries(deps.db, [
    () => loadSnapshot(deps.db, { now }),
    () => allOrganizationPlans(deps.db),
  ])
  const having = holders(snapshot, orgs, key, now)
  const io = deps.io
  io.print(`${featureLabel(key)} (${key})`)
  io.print(`Stage: ${stageOf(snapshot, key)}`)
  io.print(`Needs: ${prerequisitesOf(key).join(', ') || 'nothing'}`)
  io.print(
    `Plans: ${
      snapshot.latestPlans
        .filter((p) => p.features.has(key))
        .map((p) => p.planName)
        .join(', ') || 'none'
    }`,
  )
  for (const group of ['internal', 'pilot', 'standard'] as const) {
    const names = having.filter((o) => o.releaseGroup === group).map((o) => o.name)
    io.print(`Available to ${group}: ${names.length ? names.join(', ') : 'none'}`)
  }
  const overrides = await deps.db
    .select({
      name: organizations.name,
      kind: organizationOverrides.kind,
      enabled: organizationOverrides.enabled,
      expiresAt: organizationOverrides.expiresAt,
    })
    .from(organizationOverrides)
    .innerJoin(organizations, eq(organizations.id, organizationOverrides.organizationId))
    .where(and(eq(organizationOverrides.key, key), isNull(organizationOverrides.clearedAt)))
  const live = overrides.filter((o) => isLive(o, now))
  io.print(live.length ? 'Overrides:' : 'Overrides: none')
  for (const o of live) {
    const until = o.expiresAt ? ` until ${formatDate(o.expiresAt)}` : ''
    io.print(`  ${o.name}: ${o.kind} ${o.enabled ? 'on' : 'off'}${until}`)
  }
  const history = await deps.db
    .select({
      at: platformAuditEvents.createdAt,
      who: platformAuditEvents.actorName,
      action: platformAuditEvents.action,
      reason: platformAuditEvents.reason,
    })
    .from(platformAuditEvents)
    .where(eq(platformAuditEvents.targetKey, key))
    .orderBy(desc(platformAuditEvents.createdAt))
    .limit(5)
  if (history.length) io.print('Recent changes:')
  for (const h of history) io.print(`  ${formatDate(h.at)}  ${h.who}  ${h.action}  "${h.reason}"`)
}

async function stage(deps: CommandDeps, parsed: Parsed): Promise<void> {
  const key = featureArg(parsed.positionals[1])
  const to = stageArg(parsed.positionals[2])
  const { actor, reason } = await authorise(deps, parsed, 'flags stage')
  const preview = await previewStage(deps.db, key, to, deps.now())
  if (!(await confirm(deps, parsed, preview.lines))) return
  deps.io.print(await setStage(deps.db, actor, { key, stage: to, reason }))
}

async function group(deps: CommandDeps, parsed: Parsed): Promise<void> {
  const org = await resolveOrganization(deps.db, parsed.positionals[1] ?? '')
  const to = groupArg(parsed.positionals[2])
  const { actor, reason } = await authorise(deps, parsed, 'flags group')
  const preview = await previewGroup(deps.db, org, to, deps.now())
  if (!(await confirm(deps, parsed, preview.lines))) return
  deps.io.print(await setReleaseGroup(deps.db, actor, { organization: org, group: to, reason }))
}

async function override(deps: CommandDeps, parsed: Parsed): Promise<void> {
  const org = await resolveOrganization(deps.db, parsed.positionals[1] ?? '')
  const key = featureArg(parsed.positionals[2])
  const value = onOffClear(parsed.positionals[3])
  const { actor, reason } = await authorise(
    deps,
    parsed,
    value === 'clear' ? 'flags override clear' : 'flags override',
  )
  const preview = await previewReleaseOverride(deps.db, org, key, value, parsed.until, deps.now())
  if (!(await confirm(deps, parsed, preview.lines))) return
  deps.io.print(
    await setReleaseOverride(
      deps.db,
      actor,
      { organization: org, key, value, until: parsed.until, reason },
      deps.now(),
    ),
  )
}

/**
 * `flags paystack all off|on`: the console's *All Paystack, everyone* switch for when the console
 * is down (B6, coordinator decision 1), through the same operation, so it's audited and takes
 * the same lock and chain rule.
 */
async function paystack(deps: CommandDeps, parsed: Parsed): Promise<void> {
  if (parsed.positionals[1] !== 'all') {
    throw new PlatformError('Say paystack all off or paystack all on.')
  }
  const to = parsed.positionals[2]
  if (to !== 'on' && to !== 'off') throw new PlatformError('Say on or off.')
  const { actor, reason } = await authorise(deps, parsed, 'flags paystack')
  const input = { isOn: to === 'on', customerMessage: parsed.words }
  const preview = await previewSwitch(deps.db, 'all', input)
  if (!(await confirm(deps, parsed, preview.lines))) return
  deps.io.print(await setSwitch(deps.db, actor, { ...input, scope: 'all', reason }))
}

export async function flagsCommand(deps: CommandDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'list':
      return list(deps)
    case 'show':
      return show(deps, parsed)
    case 'stage':
      return stage(deps, parsed)
    case 'group':
      return group(deps, parsed)
    case 'override':
      return override(deps, parsed)
    case 'paystack':
      return paystack(deps, parsed)
    default:
      deps.io.print(FLAGS_HELP)
  }
}
