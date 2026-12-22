import { beforeEach, describe, expect, it } from 'vitest'
import { rememberedProject, rememberProject, resolveProject } from './current-project'

const options = [
  { id: 'a', name: 'Victoria Gardens Phase 2' },
  { id: 'b', name: 'Lekki Pearl' },
]

describe('the project filter', () => {
  beforeEach(() => localStorage.clear())

  it('shows all projects with nothing chosen', () => {
    expect(resolveProject(undefined, options)).toEqual({ project: null, invalid: false })
  })

  it('finds a project in view', () => {
    expect(resolveProject('b', options).project?.name).toBe('Lekki Pearl')
  })

  it('reports an unknown or out-of-scope id the same way, so it can be dropped once', () => {
    expect(resolveProject('zzz', options)).toEqual({ project: null, invalid: true })
  })

  it('remembers the choice per organization on this device', () => {
    rememberProject('org-1', 'a')
    expect(rememberedProject('org-1')).toBe('a')
    expect(rememberedProject('org-2')).toBeNull()
    rememberProject('org-1', null)
    expect(rememberedProject('org-1')).toBeNull()
  })
})
