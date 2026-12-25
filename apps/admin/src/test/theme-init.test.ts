import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { THEME_KEY } from '@vento/ui/lib/theme'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8')

describe('the pre-paint theme script', () => {
  it('is a file loaded from <head>, never inline, so the admin CSP needs no unsafe-inline', () => {
    const html = read('../../index.html')
    expect(html).toContain('<script src="/theme-init.js"></script>')
    expect(html).not.toMatch(/<script>/)
    expect(html.indexOf('/theme-init.js')).toBeLessThan(html.indexOf('</head>'))
  })

  it('uses the same key and values as @vento/ui/lib/theme', () => {
    const script = read('../../public/theme-init.js')
    expect(script).toContain(`localStorage.getItem('${THEME_KEY}')`)
    expect(script).toContain("stored === 'dark'")
    expect(script).toContain("stored === 'system'")
  })
})
