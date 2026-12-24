import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Every module the package holds must be importable as `@vento/ui/<dir>/<name>`: a file whose
// extension differs from its folder's pattern needs its own entry in package.json `exports`.

const root = join(import.meta.dirname, '..')
const exportsMap: Record<string, string> = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
).exports

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : []
  })
}

/** Node's rule: an exact key wins, then the pattern with the longest prefix before its `*`. */
function resolveExport(subpath: string): string | null {
  const exact = exportsMap[subpath]
  if (exact) return exact
  const match = Object.keys(exportsMap)
    .filter((key) => key.includes('*'))
    .map((key) => {
      const [prefix = '', suffix = ''] = key.split('*')
      const fits = subpath.startsWith(prefix) && subpath.endsWith(suffix)
      return fits
        ? { key, prefix, star: subpath.slice(prefix.length, subpath.length - suffix.length) }
        : null
    })
    .filter((m) => m !== null)
    .sort((a, b) => b.prefix.length - a.prefix.length)[0]
  return match ? (exportsMap[match.key]?.replace('*', match.star) ?? null) : null
}

describe('package exports', () => {
  it('resolve every module to a file that exists', () => {
    const modules = ['ui', 'components', 'shell', 'lib', 'account', 'team', 'test'].flatMap((dir) =>
      files(join(root, 'src', dir)),
    )
    expect(modules.length).toBeGreaterThan(120)
    const broken = modules.filter((file) => {
      const subpath = `./${relative(join(root, 'src'), file).replace(/\.tsx?$/, '')}`
      const target = resolveExport(subpath)
      return !target || join(root, target) !== file || !existsSync(join(root, target))
    })
    expect(broken.map((file) => relative(root, file))).toEqual([])
  })
})
