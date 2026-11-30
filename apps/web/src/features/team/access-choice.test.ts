import type { EntityAccess } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { accessValueOf, chosenAccess, currentAccess, invitationAccess } from './access-choice'

const projects: EntityAccess = {
  kind: 'projects',
  projects: [
    { id: 'p-victoria', name: 'Victoria Gardens Phase 2' },
    { id: 'p-lekki', name: 'Lekki Pearl Court' },
  ],
  hiddenCount: 0,
}
const companies: EntityAccess = {
  kind: 'some',
  entities: [{ id: 'e-victoria', name: 'Victoria Gardens Dev. Ltd' }],
  hiddenCount: 1,
}

describe('chosenAccess', () => {
  it('sends all companies with the project limit cleared', () => {
    expect(chosenAccess({ mode: 'all', ids: ['e-victoria'], projectIds: ['p-lekki'] })).toEqual({
      entityIds: null,
      projectIds: null,
    })
  })

  it('sends some companies with the project limit cleared', () => {
    expect(chosenAccess({ mode: 'some', ids: ['e-victoria'], projectIds: ['p-lekki'] })).toEqual({
      entityIds: ['e-victoria'],
      projectIds: null,
    })
  })

  it('sends some projects with no company limit', () => {
    expect(
      chosenAccess({ mode: 'projects', ids: ['e-victoria'], projectIds: ['p-lekki'] }),
    ).toEqual({ entityIds: null, projectIds: ['p-lekki'] })
  })
})

describe('currentAccess', () => {
  it('keeps a project limit by leaving projectIds out', () => {
    expect(currentAccess({ access: projects })).toEqual({ entityIds: null })
  })

  it('keeps the visible companies of a company limit', () => {
    expect(currentAccess({ access: companies })).toEqual({ entityIds: ['e-victoria'] })
  })

  it('keeps all companies', () => {
    expect(currentAccess({ access: { kind: 'all' } })).toEqual({ entityIds: null })
  })
})

describe('invitationAccess', () => {
  it('sends an invitation’s projects again, as nothing is kept for it', () => {
    expect(invitationAccess(projects)).toEqual({
      entityIds: null,
      projectIds: ['p-victoria', 'p-lekki'],
    })
  })

  it('sends an invitation’s companies, or all companies, without projects', () => {
    expect(invitationAccess(companies)).toEqual({ entityIds: ['e-victoria'] })
    expect(invitationAccess({ kind: 'all' })).toEqual({ entityIds: null })
  })
})

describe('accessValueOf', () => {
  it('starts the form on the row’s kind', () => {
    expect(accessValueOf(projects)).toEqual({
      mode: 'projects',
      ids: [],
      projectIds: ['p-victoria', 'p-lekki'],
    })
    expect(accessValueOf({ kind: 'all' }).mode).toBe('all')
  })
})
