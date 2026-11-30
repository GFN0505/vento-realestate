import type { MeProject } from '@vento/shared'
import { useEffect, useSyncExternalStore } from 'react'
import type { AccessValue } from '../access-choice'
import { type ParsedEmail, parseEmails, toParsed } from './parse-emails'

/*
 * What's typed in the Invite people sheet. It lives outside React, so it survives the sheet
 * closing by Esc, a failed request, the session-expired dialog and signing in again (spec: never
 * lose what was typed). Sending, or Cancel, clears it.
 */

/** A clash the server reported for this row (spec: every clashing row is marked at once). */
export type RowClash =
  | { kind: 'member' }
  | { kind: 'invited'; invitationId: string }
  /** An email that can't be invited (a staff account, decision 0023; shown neutrally, audit L4). */
  | { kind: 'staff' }

export type InviteRow = ParsedEmail & {
  /** null = the role chosen for everyone. */
  roleId: string | null
  clash: RowClash | null
}

export type InviteDraft = {
  /** What's still in the box (an unfinished address, or what didn't fit under 20). */
  text: string
  rows: readonly InviteRow[]
  roleId: string | null
  /** "Give people different roles": each row shows its own role menu. Off by default. */
  perRow: boolean
  /** Companies or projects, one kind at a time (decision 0030). */
  access: AccessValue
  /** "Removed 1 duplicate" or the 20-at-a-time line, announced politely. */
  notice: string | null
  /** The last refusal, for the footer (plan limit, clashes, connection). */
  error: unknown
  /** **Why?** for an owner invitation that needs approval (brick 4); empty otherwise. */
  reason: string
}

export const BATCH_LIMIT_NOTICE =
  'You can invite 20 people at a time. Send these, then invite the rest.'

const empty = (
  limits: readonly string[] | null,
  projectLimits: readonly MeProject[] | null,
): InviteDraft => ({
  text: '',
  rows: [],
  roleId: null,
  perRow: false,
  // A granter limited to some companies (or projects) can only give those, all ticked to start.
  // Archived projects stay in their own limit but can't be given to anyone new.
  access: projectLimits
    ? {
        mode: 'projects',
        ids: [],
        projectIds: projectLimits.filter((p) => !p.archived).map((p) => p.id),
      }
    : { mode: limits ? 'some' : 'all', ids: limits ?? [], projectIds: [] },
  notice: null,
  error: null,
  reason: '',
})

let draft: InviteDraft = empty(null, null)
const listeners = new Set<() => void>()

function set(next: Partial<InviteDraft>) {
  draft = { ...draft, ...next }
  for (const listener of listeners) listener()
}

function noticeFor(duplicates: number, overflow: boolean): string | null {
  if (overflow) return BATCH_LIMIT_NOTICE
  if (duplicates === 0) return null
  return duplicates === 1 ? 'Removed 1 duplicate' : `Removed ${duplicates} duplicates`
}

export const inviteDraft = {
  get: () => draft,
  /** A fresh sheet for this granter (and an optional prefill from "Invite again"). */
  reset(limits: readonly string[] | null, projectLimits: readonly MeProject[] | null = null) {
    draft = empty(limits, projectLimits)
    for (const listener of listeners) listener()
  },
  setText: (text: string) => set({ text }),
  /** Turns text into rows; whatever doesn't fit stays in the box. */
  add(text: string, keep = '') {
    const result = parseEmails(
      text,
      draft.rows.map((r) => r.email),
    )
    const rows = result.added.map((p): InviteRow => ({ ...p, roleId: null, clash: null }))
    set({
      rows: [...draft.rows, ...rows],
      text: [result.rest, keep].filter(Boolean).join('\n'),
      notice: noticeFor(result.duplicates, result.rest.length > 0),
      error: null,
    })
    return rows.length
  },
  remove(email: string) {
    set({ rows: draft.rows.filter((r) => r.email !== email), notice: null, error: null })
  },
  /** After a send: the rows that went leave; any marked rows stay to be fixed. */
  removeMany(emails: readonly string[]) {
    const gone = new Set(emails)
    set({ rows: draft.rows.filter((r) => !gone.has(r.email)), notice: null })
  },
  /** One role for everyone again clears the rows' own choices. */
  setPerRow(perRow: boolean) {
    set({ perRow, rows: perRow ? draft.rows : draft.rows.map((r) => ({ ...r, roleId: null })) })
  },
  removeLast() {
    set({ rows: draft.rows.slice(0, -1), notice: null })
  },
  /** "Did you mean grace@gmail.com?" accepted. */
  replace(email: string, next: string) {
    const taken = draft.rows.some((r) => r.email === next)
    set({
      rows: taken
        ? draft.rows.filter((r) => r.email !== email)
        : draft.rows.map((r) => (r.email === email ? { ...r, ...toParsed(next), clash: null } : r)),
    })
  },
  setRowRole(email: string, roleId: string) {
    set({ rows: draft.rows.map((r) => (r.email === email ? { ...r, roleId } : r)) })
  },
  setRole: (roleId: string) => set({ roleId }),
  setAccess: (access: AccessValue) => set({ access }),
  /**
   * Drops chosen projects that aren't among the choices any more (archived meanwhile), so a
   * project nobody can see or untick never blocks Send.
   */
  keepProjects(available: ReadonlySet<string>) {
    const { access } = draft
    const projectIds = access.projectIds.filter((id) => available.has(id))
    if (projectIds.length !== access.projectIds.length) set({ access: { ...access, projectIds } })
  },
  setError: (error: unknown) => set({ error }),
  setReason: (reason: string) => set({ reason }),
  /** Marks every row the server says is already in or invited. */
  markClashes(
    members: readonly string[],
    invited: readonly { email: string; id: string }[],
    staff: readonly string[] = [],
  ) {
    const member = new Set(members.map((e) => e.toLowerCase()))
    const staffEmails = new Set(staff.map((e) => e.toLowerCase()))
    const pending = new Map(invited.map((i) => [i.email.toLowerCase(), i.id]))
    set({
      rows: draft.rows.map((r) => {
        if (staffEmails.has(r.email)) return { ...r, clash: { kind: 'staff' } }
        if (member.has(r.email)) return { ...r, clash: { kind: 'member' } }
        const id = pending.get(r.email)
        return id ? { ...r, clash: { kind: 'invited', invitationId: id } } : r
      }),
    })
  },
}

export function useInviteDraft(): InviteDraft {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => draft,
    () => draft,
  )
}

/**
 * Once the project choices load (all of them, not a first page of many), chosen projects that
 * aren't among them leave the draft: an archived project can't be given (decision 0030).
 */
export function useKeepAvailableProjects(
  options: { items: readonly { id: string }[]; total: number } | undefined,
) {
  useEffect(() => {
    if (!options || options.total > options.items.length) return
    inviteDraft.keepProjects(new Set(options.items.map((p) => p.id)))
  }, [options])
}
