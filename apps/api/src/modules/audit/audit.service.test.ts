import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { runWithRequestScope } from '@/lib/request-scope'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { recordAccountEvent, recordAudit, redact } from './audit.service'

const actor = { userId: null, name: 'Test' }

describe('audit trail', () => {
  it('refuses UPDATE, DELETE and TRUNCATE, even for the table owner', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await recordAudit(tx, {
        organizationId: org.id,
        action: 'organization.updated',
        actor,
        target: { type: 'organization' },
      })
      for (const statement of [
        sql`update audit_events set actor_name = 'x' where organization_id = ${org.id}`,
        sql`delete from audit_events where organization_id = ${org.id}`,
      ]) {
        await expect(tx.transaction((inner) => inner.execute(statement))).rejects.toMatchObject({
          cause: { message: 'audit events are append-only' },
        })
      }
      // TRUNCATE is checked in the catalogue, not run: it takes an ACCESS EXCLUSIVE lock before
      // its trigger fires, so it waits for every parallel test that has written an audit event.
      // The trigger calls the function the two statements above have just shown to refuse.
      const truncate = await tx.execute(sql`
        select p.proname as function
        from pg_trigger t join pg_proc p on p.oid = t.tgfoid
        where t.tgrelid = 'audit_events'::regclass and t.tgname = 'audit_events_no_truncate'
          and t.tgenabled <> 'D' and (t.tgtype & 2) <> 0 and (t.tgtype & 32) <> 0
      `)
      expect(truncate.rows).toEqual([{ function: 'audit_events_append_only' }])
    }))

  it('drops keys that could hold a personal ID number, as a backstop (decision 0041)', () => {
    expect(
      redact({
        idNumber: '00012345678',
        nin: '00012345678',
        directorNin: 'x',
        director_nin: 'x',
        passportNumber: 'B04774921',
        driversLicence: 'x',
        license: 'x',
        idNumberCiphertext: 'x',
        nested: [{ ninLast4: '5678', remaining: 2, planning: 'ok' }],
        identityNumber: 'Added',
        idType: 'Added',
        running: true,
      }),
    ).toEqual({
      nested: [{ remaining: 2, planning: 'ok' }],
      identityNumber: 'Added',
      idType: 'Added',
      running: true,
    })
  })

  it('reads ID keys in any spelling, keeping only the markers (review 6)', () => {
    const spellings = [
      'idNumber',
      'id_number',
      'ID_NUMBER',
      'id-number',
      'identityNumber',
      'nationalId',
      'national_id',
      'idNo',
      'id_no',
      'documentNumber',
      'NIN',
      'NINs',
      'directorNin',
      'passportNo',
      'driversLicense',
    ]
    for (const key of spellings) {
      expect(redact({ [key]: '00012345678' }), key).toEqual({})
      expect(redact({ [key]: 'Changed' }), key).toEqual({ [key]: 'Changed' })
      expect(redact({ [key]: { value: '00012345678' } }), key).toEqual({})
    }
    expect(redact({ idType: 'nin', video: 1, paidNow: true, remaining: 2, noted: 'x' })).toEqual({
      idType: 'nin',
      video: 1,
      paidNow: true,
      remaining: 2,
      noted: 'x',
    })
  })

  it('strips passwords, codes, secrets and tokens at any depth', () => {
    expect(
      redact({
        name: 'A',
        password: 'x',
        nested: { backupCodes: ['1'], token: 't', ok: 1 },
        list: [{ secret: 's', v: 2 }],
      }),
    ).toEqual({ name: 'A', nested: { ok: 1 }, list: [{ v: 2 }] })
  })

  // Decision 0061: integration keys by name, and a Paystack key by its value under any name.
  it('strips api keys, private keys and any Paystack key value at any depth', () => {
    const planted = 'sk_test_PLANTEDsecret0000a91c'
    const out = redact({
      apiKey: 'k',
      api_key: 'k',
      privateKey: 'k',
      note: `pasted ${planted}`,
      mode: 'test',
      keyLast4: 'a91c',
      nested: { value: 'pk_live_abc', list: ['ok', planted, { x: planted }] },
    })
    expect(out).toEqual({ mode: 'test', keyLast4: 'a91c', nested: { list: ['ok', {}] } })
    expect(JSON.stringify(out)).not.toMatch(/PLANTED|sk_test_|pk_live_/)
    // Words that merely mention a key stay.
    expect(redact({ note: 'risk_test_ done', skip: 'desk_live_x' })).toEqual({
      note: 'risk_test_ done',
      skip: 'desk_live_x',
    })
  })

  it('masks a Paystack key pasted into a record label or a person’s name', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const planted = 'sk_test_PLANTEDsecret0000a91c'
      await recordAudit(tx, {
        organizationId: org.id,
        action: 'organization.updated',
        actor: { ...actor, name: `Tunde ${planted}` },
        target: { type: 'organization', label: `Paystack ${planted} · desk_live_x` },
      })
      const rows = await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, org.id))
      expect(JSON.stringify(rows)).not.toMatch(/PLANTED|sk_test_/)
      expect(rows[0]).toMatchObject({
        actorName: 'Tunde ••••',
        targetLabel: 'Paystack •••• · desk_live_x',
      })
    }))

  it('never stores a full IP address, only the masked one from the request', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const scope = {
        requestId: 'r1',
        ip: '102.89.34.17',
        ipMasked: '102.89.34.x',
        userAgent: null,
        userAgentSummary: null,
        auth: {},
      }
      await runWithRequestScope(scope, () =>
        recordAudit(tx, {
          organizationId: org.id,
          action: 'organization.updated',
          actor,
          target: { type: 'organization' },
          metadata: { note: 'hi' },
        }),
      )
      const rows = await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, org.id))
      expect(JSON.stringify(rows)).not.toContain('102.89.34.17')
      expect(rows[0]).toMatchObject({ ipMasked: '102.89.34.x', requestId: 'r1' })
    }))

  it('leaves out the device details for the public form, keeping the request id', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const scope = {
        requestId: 'r2',
        ip: '102.89.34.17',
        ipMasked: '102.89.34.x',
        userAgent: 'Mozilla/5.0',
        userAgentSummary: 'Chrome on Android',
        auth: {},
      }
      await runWithRequestScope(scope, () =>
        recordAudit(tx, {
          organizationId: org.id,
          action: 'organization.updated',
          actor: { userId: null, name: 'Application form' },
          target: { type: 'organization' },
          withoutClient: true,
        }),
      )
      const [row] = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, org.id))
      expect(row).toMatchObject({ requestId: 'r2', ipMasked: null, userAgentSummary: null })
    }))

  it('records account events once for each organization the person belongs to', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const aisha = await createMember(tx, a, { role: 'finance' })
      const b = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      await createMember(tx, b, { role: 'viewer', user: aisha.user })
      const written = await recordAccountEvent(tx, {
        userId: aisha.user.id,
        action: 'auth.signed_in',
        actor: { userId: aisha.user.id, name: aisha.user.name },
      })
      expect(written).toBe(2)
    }))

  it('rolls back with the change it records', async () => {
    const org = await createOrganization(db, { name: 'Rollback Audit Ltd' })
    await expect(
      db.transaction(async (tx) => {
        await recordAudit(tx, {
          organizationId: org.id,
          action: 'organization.updated',
          actor,
          target: { type: 'organization' },
        })
        throw new Error('service failed')
      }),
    ).rejects.toThrow('service failed')
    expect(
      await db.select().from(auditEvents).where(eq(auditEvents.organizationId, org.id)),
    ).toHaveLength(0)
  })

  it('keeps passwords, codes and full IPs out of every event written by the flows', async () => {
    const rows = await db.select().from(auditEvents)
    const text = JSON.stringify(rows)
    // Keys, not values: a lockout's reason is legitimately the word "password".
    expect(text).not.toMatch(/Parkview-gate-2026|"(password|secret|token|code|backupCodes)":/)
  })
})
