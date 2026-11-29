import { describe, expect, it } from 'vitest'
import { appPath } from './app-path'

describe('appPath', () => {
  it('keeps a path inside the app', () => {
    expect(appPath('/land/0190?tab=encumbrances&preview=0191')).toBe(
      '/land/0190?tab=encumbrances&preview=0191',
    )
  })

  it.each([
    ['//evil.example'],
    ['/\\evil.example'],
    ['/\t/evil.example'],
    ['/\n/evil.example'],
    ['javascript:alert(1)'],
    ['https://evil.example/land'],
    ['land/0190'],
  ])('refuses %j', (link) => {
    expect(appPath(link)).toBeNull()
  })

  it('refuses a missing link', () => {
    expect(appPath(null)).toBeNull()
    expect(appPath(undefined)).toBeNull()
  })
})
