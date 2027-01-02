import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { platformAuditEvents } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { newestSwitch } from '@/platform/operations/paystack-switches'
import { withRollback } from '@/test/db'
import { createSuperAdmin } from '@/test/factories'
import { memoryIo } from './io'
import { runCommand } from './run'

// Coordinator decision 1 (1 Jan 2027): `flags paystack all off|on --reason … --words …
// --by <email> --break-glass`, for when the console is down, through the same operation
// (audited, same race rule). Refused without --break-glass like every command-line change.

async function run(db: DbOrTx, args: string[]) {
  const io = memoryIo([true])
  const mailer = createMemoryTransport()
  const code = await runCommand('flags', args, {
    db,
    io,
    operator: 'ada@api-1',
    mailer,
    now: () => new Date(),
  })
  return { code, io, mailer }
}

const off = (email: string) => [
  'paystack',
  'all',
  'off',
  '--reason',
  'Console down during incident',
  '--words',
  'Card payments are off for now.',
  '--by',
  email,
  '--yes',
]

describe('platform paystack all', { timeout: 60_000 }, () => {
  it('turns all Paystack off and on again with --break-glass, audited as a command', () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const first = await run(tx, [...off(admin.email), '--break-glass'])
      expect(first.code, first.io.errors.join('\n')).toBe(0)
      // The break-glass notice goes to the --by person (and every other super-admin).
      expect(first.mailer.to(admin.email).map((m) => m.tag)).toContain('platform_notice')
      expect(await newestSwitch(tx, 'all')).toMatchObject({
        isOn: false,
        customerMessage: 'Card payments are off for now.',
      })
      const back = await run(tx, [
        'paystack',
        'all',
        'on',
        '--reason',
        'Resolved',
        '--by',
        admin.email,
        '--yes',
        '--break-glass',
      ])
      expect(back.code, back.io.errors.join('\n')).toBe(0)
      expect(await newestSwitch(tx, 'all')).toMatchObject({ isOn: true })
      const rows = await tx
        .select({ action: platformAuditEvents.action, channel: platformAuditEvents.channel })
        .from(platformAuditEvents)
        .where(eq(platformAuditEvents.actorUserId, admin.id))
      expect(rows).toEqual([
        { action: 'paystack.switch_changed', channel: 'command' },
        { action: 'paystack.switch_changed', channel: 'command' },
      ])
    }))

  it('refuses without --break-glass and writes nothing', () =>
    withRollback(async (tx) => {
      const admin = await createSuperAdmin(tx)
      const { code } = await run(tx, off(admin.email))
      expect(code).toBe(1)
      const rows = await tx.execute(sql`select 1 from paystack_switches
        where changed_by_user_id = ${admin.id}`)
      expect(rows.rows).toEqual([])
    }))
})
