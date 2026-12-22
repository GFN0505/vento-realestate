import type { Me } from '@vento/shared'
import { markDeviceUser } from '@/lib/site-diary-device'
import { siteDb } from '../outbox/db'
import type { SessionRecord } from '../outbox/types'

// The last-session snapshot for the offline start (decision 0031): enough of `me` to open the
// diary form as the last person signed in on this phone, until their session's expiry. Only
// what the form and shell need is kept; contact details, the plan, other organizations and
// approvals are left out. Sign-out, a 401 or 403 and the expiry delete it.

/** `me` without what the offline form doesn't need. */
export function scrubMe(me: Me): Me {
  return {
    ...me,
    user: { ...me.user, email: '', companyName: null },
    plan: null,
    organizations: me.organization
      ? [
          {
            id: me.organization.id,
            name: me.organization.name,
            roleName: me.member?.role.name ?? '',
          },
        ]
      : [],
    nextStep: 'ready',
    twoStepRequired: false,
    twoStepRequiredBy: null,
    twoStepSetupBy: null,
    canAddCompany: false,
    console: null,
    approvalsWaiting: 0,
    canSeeApprovals: false,
  }
}

/** Keeps `me` with its session's expiry (ISO), and marks whose offline start this phone holds. */
export async function saveSnapshot(me: Me, expiresAt: string, now = new Date()): Promise<void> {
  const db = await siteDb()
  await db.put('session', { key: 'last', savedAt: now.toISOString(), expiresAt, me: scrubMe(me) })
  markDeviceUser(me.user.id)
}

export async function loadSnapshot(): Promise<SessionRecord | undefined> {
  const db = await siteDb()
  return db.get('session', 'last')
}
