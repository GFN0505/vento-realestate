import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { findRepoRoot } from '@/lib/repo-root'

// "About Vento Real Estate" (spec "How it works" 7): what's new from the latest CHANGELOG.md
// entries (shipped with the API build), and support details from ASK_VENTO_SUPPORT_* only. Plan,
// price and billing questions go to support; Ask never guesses a price.

export const NO_SUPPORT_DETAILS = 'Contact the Vento Real Estate team.'

const WHATS_NEW = 6
const BULLET_CHARS = 280

function changelogPath(): string | null {
  const beside = fileURLToPath(new URL('./CHANGELOG.md', import.meta.url))
  if (existsSync(beside)) return beside
  const root = findRepoRoot(fileURLToPath(new URL('.', import.meta.url)))
  const repo = root ? join(root, 'CHANGELOG.md') : null
  return repo && existsSync(repo) ? repo : null
}

/** The newest entries' bullets, plain text, each cut to a sentence or two. */
export function whatsNewFrom(markdown: string, limit = WHATS_NEW): string[] {
  const bullets: string[] = []
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('- ')) continue
    const text = line
      .slice(2)
      .replace(/\*\*|\*/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .trim()
    bullets.push(text.length > BULLET_CHARS ? `${text.slice(0, BULLET_CHARS)}…` : text)
    if (bullets.length >= limit) break
  }
  return bullets
}

let cached: string[] | null = null

export function whatsNew(): string[] {
  if (cached) return cached
  const path = changelogPath()
  try {
    cached = path ? whatsNewFrom(readFileSync(path, 'utf8')) : []
  } catch {
    cached = []
  }
  if (cached.length === 0) logger.warn('ask_changelog_missing', {})
  return cached
}

export type SupportDetails = {
  email: string | null
  phone: string | null
  whatsapp: string | null
  /** With none set: "Contact the Vento Real Estate team." */
  say: string | null
}

export function supportDetails(
  source: Pick<
    typeof env,
    'ASK_VENTO_SUPPORT_EMAIL' | 'ASK_VENTO_SUPPORT_PHONE' | 'ASK_VENTO_SUPPORT_WHATSAPP'
  > = env,
): SupportDetails {
  const email = source.ASK_VENTO_SUPPORT_EMAIL ?? null
  const phone = source.ASK_VENTO_SUPPORT_PHONE ?? null
  const whatsapp = source.ASK_VENTO_SUPPORT_WHATSAPP ?? null
  return { email, phone, whatsapp, say: email || phone || whatsapp ? null : NO_SUPPORT_DETAILS }
}
