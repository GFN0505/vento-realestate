import { describe, expect, it } from 'vitest'
import { accessUnchanged, snapshotOf } from './access-snapshot'

const a = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e01'
const b = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e02'
const rows = (entities: string[], projects: string[]) => ({
  entities: entities.map((id) => ({ id, name: id })),
  projects: projects.map((id) => ({ id, name: id, entityId: a })),
})

describe('access snapshot', () => {
  it('records the kind and the rows, sorted', () => {
    expect(snapshotOf(rows([], [b, a]))).toEqual({
      kind: 'projects',
      entityIds: [],
      projectIds: [a, b],
    })
    expect(snapshotOf(rows([], [])).kind).toBe('all')
    expect(snapshotOf(rows([a], [])).kind).toBe('entities')
  })

  it('is unchanged only when kind and rows match', () => {
    const recorded = snapshotOf(rows([], [a]))
    expect(accessUnchanged(recorded, rows([], [a]))).toBe(true)
    expect(accessUnchanged(recorded, rows([], [a, b]))).toBe(false)
    expect(accessUnchanged(recorded, rows([b], []))).toBe(false)
    expect(accessUnchanged(recorded, rows([], []))).toBe(false)
  })

  it('treats a request saved before access was recorded as stale once projects are limited', () => {
    expect(accessUnchanged(undefined, rows([a], []))).toBe(true)
    expect(accessUnchanged(undefined, rows([], [a]))).toBe(false)
  })
})
