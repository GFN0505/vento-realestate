import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { logger } from '@/lib/logger'
import { findRepoRoot } from '@/lib/repo-root'

// The help articles Ask answers how-to questions from (spec "How it works" 6), read once at API
// start. The build copies docs/help beside the bundle (tsdown.config.ts); from source they're
// read in the repository. A file that can't be read or has no "# Title" is skipped with a
// warning, never a crash.

export type HelpArticle = {
  /** Relative to docs/help: "sales/reschedule-a-payment-plan.md". */
  path: string
  title: string
  /** The Markdown after the title. */
  body: string
}

/** dist/help beside the bundle, then the repository's docs/help. */
export function helpDir(): string | null {
  const beside = fileURLToPath(new URL('./help/', import.meta.url))
  if (existsSync(join(beside, 'README.md'))) return beside
  const root = findRepoRoot(fileURLToPath(new URL('.', import.meta.url)))
  const repo = root ? join(root, 'docs', 'help') : null
  return repo && existsSync(repo) ? repo : null
}

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return markdownFiles(path)
    return name.endsWith('.md') && name !== 'README.md' ? [path] : []
  })
}

/** One article, or null (with a warning) when it can't be used. */
export function parseArticle(path: string, text: string): HelpArticle | null {
  const match = /^#\s+(.+)\r?\n([\s\S]*)$/.exec(text.trimStart())
  const title = match?.[1]?.trim()
  if (!match || !title) {
    logger.warn('ask_help_article_skipped', { path, reason: 'no title' })
    return null
  }
  return { path, title, body: (match[2] ?? '').trim() }
}

export function loadArticles(dir: string | null = helpDir()): HelpArticle[] {
  if (!dir) {
    logger.warn('ask_help_missing', { reason: 'no docs/help beside the code' })
    return []
  }
  return markdownFiles(dir).flatMap((file) => {
    const path = relative(dir, file).split('\\').join('/')
    try {
      const article = parseArticle(path, readFileSync(file, 'utf8'))
      return article ? [article] : []
    } catch {
      logger.warn('ask_help_article_skipped', { path, reason: 'unreadable' })
      return []
    }
  })
}

let cached: HelpArticle[] | null = null

/** The articles, read on first use and kept for the life of the process. */
export function helpArticles(): HelpArticle[] {
  cached ??= loadArticles()
  return cached
}
