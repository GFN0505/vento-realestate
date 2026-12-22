import { beforeEach, describe, expect, it } from 'vitest'
import { inviteDraft } from './use-invite-draft'

const VICTORIA = { id: 'p-victoria', name: 'Victoria Gardens Phase 2', archived: false }
const PHASE_3 = { id: 'p-phase-3', name: 'Victoria Gardens Phase 3', archived: true }

beforeEach(() => inviteDraft.reset(null))

describe('Invite draft access', () => {
  it('starts an inviter limited to projects on their active projects only', () => {
    inviteDraft.reset(null, [VICTORIA, PHASE_3])

    expect(inviteDraft.get().access).toEqual({
      mode: 'projects',
      ids: [],
      projectIds: [VICTORIA.id],
    })
  })

  it('drops chosen projects that are no longer among the choices', () => {
    inviteDraft.setAccess({ mode: 'projects', ids: [], projectIds: [VICTORIA.id, PHASE_3.id] })

    inviteDraft.keepProjects(new Set([VICTORIA.id]))

    expect(inviteDraft.get().access.projectIds).toEqual([VICTORIA.id])
  })
})
