import { eq } from 'drizzle-orm'
import { organizations } from '@/db/schema'
import type { Keyring } from '@/pii/kek-format'
import { keyring } from '@/pii/keyring'
import { rewrapDataKeys, rotateDataKey } from '@/pii/rotation'
import { recordPlatformAudit } from '../platform-audit'
import { PlatformError } from '../platform-error'
import { requireSuperAdmin } from '../super-admins'
import { type CommandDeps, confirm, type Parsed, requireReason } from './context'

export const PII_HELP = `Usage: pnpm pii <command> --by <super-admin email> --reason "…"
  rewrap            rewraps every organization's data key under the current key in PII_KEKS
                    (the first one). Add the new key in front first, run this, then remove the
                    old key. No ID number changes.
  rotate-data-key   --organization <id>: a new data key for one organization; every ID number is
                    re-encrypted and re-hashed under it and the old key retired (suspected
                    exposure). Decision 0041; RUNBOOK has the steps.`

/** The keyring the command uses; tests pass their own. */
export type PiiDeps = CommandDeps & { keyring?: Keyring }

async function runRewrap(deps: PiiDeps, parsed: Parsed): Promise<void> {
  const actor = await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const reason = requireReason(parsed.reason)
  const ring = deps.keyring ?? keyring()
  const ok = await confirm(deps, parsed, [
    `Rewrap every organization's data key under ${ring.current.id}.`,
  ])
  if (!ok) return
  const rewrapped = await rewrapDataKeys(deps.db, ring, (tx, count) =>
    recordPlatformAudit(tx, {
      actor,
      action: 'pii.keys_rewrapped',
      targetType: 'data_key',
      targetKey: ring.current.id,
      reason,
      metadata: { rewrapped: count, kekId: ring.current.id },
    }),
  )
  deps.io.print(
    `Data keys rewrapped under ${ring.current.id}: ${rewrapped}. Keys under other KEKs can now be removed from PII_KEKS.`,
  )
}

async function runRotate(deps: PiiDeps, parsed: Parsed): Promise<void> {
  const actor = await requireSuperAdmin(deps.db, parsed.by, deps.operator)
  const reason = requireReason(parsed.reason)
  const organizationId = parsed.organization?.trim() ?? ''
  const [org] = /^[0-9a-f-]{36}$/i.test(organizationId)
    ? await deps.db
        .select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
    : []
  if (!org) throw new PlatformError('Name the organization with --organization <id>.')
  const ok = await confirm(deps, parsed, [
    `Rotate ${org.name}'s data key: every ID number is re-encrypted under a new key.`,
  ])
  if (!ok) return
  const result = await rotateDataKey(deps.db, org.id, deps.keyring ?? keyring(), (tx, done) =>
    recordPlatformAudit(tx, {
      actor,
      action: 'pii.data_key_rotated',
      targetType: 'organization',
      targetKey: org.id,
      organizationId: org.id,
      reason,
      metadata: {
        kyc: done.kyc,
        applications: done.applications,
        vendorTaxIds: done.vendorTaxIds,
        integrationSecrets: done.integrationSecrets,
        paymentLinks: done.paymentLinks,
      },
    }),
  )
  if (!result) {
    deps.io.print(`${org.name} has no data key yet: nothing to rotate.`)
    return
  }
  deps.io.print(
    `${org.name}'s data key rotated. ID numbers re-encrypted: ${result.kyc} on KYC, ${result.applications} on applications, ${result.vendorTaxIds} vendor tax IDs. Integration secrets re-encrypted: ${result.integrationSecrets}. Payment links re-sealed: ${result.paymentLinks}.`,
  )
}

export async function piiCommand(deps: PiiDeps, parsed: Parsed): Promise<void> {
  switch (parsed.positionals[0]) {
    case 'rewrap':
      return runRewrap(deps, parsed)
    case 'rotate-data-key':
      return runRotate(deps, parsed)
    default:
      deps.io.print(PII_HELP)
  }
}
