import { QueryClient } from '@tanstack/react-query'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it } from 'vitest'
import { orpc } from '@/lib/orpc'
import { watchAccess } from './access-watch'

const ME = orpc.account.me.queryKey()
const BOQ = orpc.projects.boq.list.queryKey({
  input: { projectId: '0193a000-0000-7000-8000-000000000001', page: 1 },
})

function setup() {
  const client = new QueryClient()
  watchAccess(client)
  const me = testMe('project_manager')
  client.setQueryData(ME, me)
  client.setQueryData(BOQ, { items: [] } as never)
  return { client, me }
}

describe('cached Projects reads when access changes', () => {
  it('keeps them when a fresh me says the same', () => {
    const { client, me } = setup()
    client.setQueryData(ME, { ...me })
    expect(client.getQueryData(BOQ)).toEqual({ items: [] })
  })

  it('drops them when the project limit, role or permissions change', () => {
    const { client, me } = setup()
    if (!me.member) throw new Error('testMe has a member')
    client.setQueryData(ME, { ...me, member: { ...me.member, projectIds: ['p'] } })
    expect(client.getQueryData(BOQ)).toBeUndefined()
  })
})
