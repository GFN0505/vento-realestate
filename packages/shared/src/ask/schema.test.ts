import { describe, expect, it } from 'vitest'
import {
  ASK_ANSWER_KINDS,
  ASK_COPY,
  ASK_REPLY_KINDS,
  askLimitReachedCopy,
  outcomeOfKind,
} from './catalog'
import { ASK_LINK_KEYS, ASK_LINKS, askHref, askLinkParams } from './links'
import { askInput, askReply, askStoredLink, askStoredReply, conversationInput } from './schema'

const page = { key: 'home' as const }
const conversationId = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'

describe('askInput', () => {
  it('trims the question and needs 1 to 500 characters', () => {
    expect(askInput.parse({ question: '  How much is overdue?  ', page }).question).toBe(
      'How much is overdue?',
    )
    expect(askInput.safeParse({ question: '   ', page }).error?.issues[0]?.message).toBe(
      'Type a question',
    )
    expect(askInput.safeParse({ question: 'x'.repeat(500), page }).success).toBe(true)
    expect(askInput.safeParse({ question: 'x'.repeat(501), page }).error?.issues[0]?.message).toBe(
      'Keep your question to 500 characters',
    )
  })

  it('keeps new lines, which Shift+Enter types', () => {
    expect(askInput.parse({ question: 'Overdue?\nIn Parkview', page }).question).toBe(
      'Overdue?\nIn Parkview',
    )
  })

  it('takes only a known page and ids, and nothing else', () => {
    expect(askInput.safeParse({ question: 'Hi', page: { key: 'payroll' } }).success).toBe(false)
    expect(
      askInput.safeParse({ question: 'Hi', page: { key: 'project', recordId: 'P-1' } }).success,
    ).toBe(false)
    expect(
      askInput.safeParse({ question: 'Hi', page, organizationId: conversationId }).success,
    ).toBe(false)
    expect(askInput.safeParse({ question: 'Hi', page, conversationId }).success).toBe(true)
  })
})

describe('conversationInput', () => {
  it('takes an optional conversation id and page only', () => {
    expect(conversationInput.parse({})).toEqual({})
    expect(conversationInput.safeParse({ conversationId: 'abc' }).success).toBe(false)
    expect(conversationInput.safeParse({ conversationId, other: 1 }).success).toBe(false)
  })

  it('takes the page as a pointer, a unit page included (brick 2)', () => {
    const unitPage = { key: 'unit' as const, recordId: conversationId }
    expect(conversationInput.parse({ page: unitPage })).toEqual({ page: unitPage })
    expect(conversationInput.safeParse({ page: { key: 'unit', recordId: 'B-12' } }).success).toBe(
      false,
    )
    expect(conversationInput.safeParse({ page: { key: 'payroll' } }).success).toBe(false)
  })
})

describe('askStoredLink', () => {
  const link = { key: 'subscription' as const, label: 'SUB-0044 · Activity' }

  it("reads brick 1's stored links with an empty scope", () => {
    expect(askStoredLink.parse({ key: 'land', label: 'Land & title' })).toEqual({
      key: 'land',
      label: 'Land & title',
      params: {},
      search: {},
      scope: {},
    })
  })

  it("keeps a record's company and project ids, and nothing else", () => {
    const scope = { entity: conversationId, project: conversationId }
    expect(askStoredLink.parse({ ...link, scope }).scope).toEqual(scope)
    expect(askStoredLink.safeParse({ ...link, scope: { entity: 'Parkview' } }).success).toBe(false)
    expect(
      askStoredLink.safeParse({ ...link, scope: { entity: conversationId, unit: conversationId } })
        .success,
    ).toBe(false)
  })
})

describe('replies', () => {
  it('allow at most 3 suggestions and 3 links', () => {
    const link = { key: 'land' as const, label: 'Land & title', href: '/land' }
    const base = { kind: 'answered', answer: 'Yes', basis: null, suggestions: [], links: [] }
    expect(askReply.safeParse(base).success).toBe(true)
    expect(askReply.safeParse({ ...base, suggestions: ['a', 'b', 'c', 'd'] }).success).toBe(false)
    expect(askReply.safeParse({ ...base, links: [link, link, link, link] }).success).toBe(false)
  })

  it('store only the model’s kinds, never a server-only reply', () => {
    const stored = { answer: 'x', basis: null, suggestions: [], links: [] }
    expect(askStoredReply.safeParse({ ...stored, kind: 'no_help' }).success).toBe(true)
    for (const kind of ['limit_reached', 'conversation_full', 'unavailable']) {
      expect(askStoredReply.safeParse({ ...stored, kind }).success, kind).toBe(false)
      expect(ASK_REPLY_KINDS).toContain(kind)
    }
  })

  it('count answered and unclear as answers, the rest as refusals', () => {
    expect(ASK_ANSWER_KINDS.map(outcomeOfKind)).toEqual([
      'answered',
      'refused',
      'answered',
      'refused',
      'refused',
    ])
  })

  it('use the spec’s fixed copy', () => {
    expect(askLimitReachedCopy(40)).toBe(
      "Your organization has used today's 40 questions. Ask again tomorrow.",
    )
    expect(ASK_COPY.conversationFull).toBe('Start a new conversation to keep asking.')
    expect(ASK_COPY.unavailable).toBe("Ask isn't answering right now. Try again shortly.")
  })
})

describe('ASK_LINKS', () => {
  it('has an entry per key with a path in the app', () => {
    expect(Object.keys(ASK_LINKS).sort()).toEqual([...ASK_LINK_KEYS].sort())
    for (const key of ASK_LINK_KEYS) expect(ASK_LINKS[key].path, key).toMatch(/^\/[a-z]/)
  })

  it('builds a URL from allowed search names only, in order', () => {
    expect(
      askHref('overdue_buyers', {}, { bucket: '90+', project: 'p1', q: 'tunde', sheet: 'remind' }),
    ).toBe('/sales/overdue?project=p1&bucket=90%2B')
    expect(askHref('receipts', {}, { entity: 'e1' })).toBe('/finance/receipts')
  })

  it('fills path params, and builds nothing when one is missing', () => {
    expect(askLinkParams('project')).toEqual(['projectId'])
    expect(askHref('project', { projectId: conversationId }, { tab: 'budget' })).toBe(
      `/projects/${conversationId}?tab=budget`,
    )
    expect(askHref('project', {}, { tab: 'budget' })).toBeNull()
  })

  it('links one sale or unit, opening on its Activity section (brick 2)', () => {
    expect(askLinkParams('subscription')).toEqual(['subscriptionId'])
    expect(askHref('subscription', { subscriptionId: conversationId }, { activity: '1' })).toBe(
      `/sales/subscriptions/${conversationId}?activity=1`,
    )
    expect(askHref('unit', { unitId: conversationId }, { activity: '1', entity: 'e1' })).toBe(
      `/sales/units/${conversationId}?activity=1`,
    )
    expect(askHref('unit', { unitId: conversationId })).toBe(`/sales/units/${conversationId}`)
    expect(ASK_LINKS.subscription).toMatchObject({ feature: 'sales', permission: 'sales' })
    expect(ASK_LINKS.unit).toMatchObject({ feature: 'sales', permission: 'sales' })
  })

  it('links one parcel, opening on its Activity tab (brick 2)', () => {
    expect(askLinkParams('parcel')).toEqual(['parcelId'])
    expect(askHref('parcel', { parcelId: conversationId }, { tab: 'activity', entity: 'e1' })).toBe(
      `/land/${conversationId}?tab=activity`,
    )
    expect(askHref('parcel', {}, { tab: 'activity' })).toBeNull()
    expect(ASK_LINKS.parcel).toMatchObject({ feature: 'land', permission: 'land' })
  })
})
