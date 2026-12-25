import { ASK_LINKS, type AskLinkKey, hasPermission } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { logger } from '@/lib/logger'
import { HELP_CATALOG, type HelpArea } from './catalog'
import type { HelpArticle } from './load'

// Keyword search over the help articles (spec "How it works" 6): title words weigh more, stop
// words are dropped, no embeddings. Only articles whose features are all on and whose page the
// person can open are searched, so with Finance off the reschedule article is never used. A miss
// is logged as a structured warning (Sentry later) with only the query's words that the help
// itself uses (titles, headings, lower-case body words, page names), at most 60 characters, so a
// buyer's name, number or email typed into a question never reaches the log.

const STOP_WORDS = new Set(
  (
    'a an and are as at be by can could do does for from get have how i in into is it its me my ' +
    'of on or our please should so that the their them then there this to us use using want we ' +
    'what when where which who why will with would you your vento real estate'
  ).split(' '),
)

/** Lower-case words without stop words, crudely singular ("plans" → "plan"). */
export function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [])
    .map((w) => w.replace(/'s$/, '').replace(/(?<=[a-z]{2}[^s])s$/, ''))
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
}

export type HelpMatch = {
  title: string
  path: string
  /** Where the article's page is, or null. */
  link: AskLinkKey | null
  /** The article text for the model to follow (the best match in full, up to a limit). */
  excerpt: string
}

const BEST_CHARS = 2400
const OTHER_CHARS = 300
const TITLE_WEIGHT = 3
/** Most of the question's words must be in the article (title or body). */
const MIN_COVERAGE = 0.6

type Readable = Pick<ServiceContext, 'features' | 'member'>

export function canRead(ctx: Readable, area: HelpArea | undefined): boolean {
  if (!area) return false
  if (!area.features.every((f) => ctx.features.has(f))) return false
  return area.module === null || hasPermission(ctx.member.permissions, area.module, 'view')
}

function score(query: readonly string[], article: HelpArticle): number {
  const title = new Set(keywords(article.title))
  const body = new Set(keywords(article.body))
  let total = 0
  let matched = 0
  for (const word of new Set(query)) {
    const inTitle = title.has(word)
    if (inTitle) total += TITLE_WEIGHT
    else if (body.has(word)) total += 1
    if (inTitle || body.has(word)) matched += 1
  }
  const coverage = query.length ? matched / new Set(query).size : 0
  return coverage >= MIN_COVERAGE && total >= TITLE_WEIGHT ? total : 0
}

/** Plain text for the model: links keep their words, images and HTML go. */
function plain(markdown: string, max: number): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/**
 * Words the help uses: every title and heading word, body words that appear in lower case (so a
 * name in an example, always capitalised, isn't one), and the page names Ask links to.
 */
export function helpVocabulary(articles: readonly HelpArticle[]): Set<string> {
  const words = new Set<string>()
  const add = (text: string) => {
    for (const w of text.toLowerCase().match(/[a-z][a-z'-]*/g) ?? []) words.add(w)
  }
  for (const a of articles) {
    add(a.title)
    for (const h of a.body.match(/^#{1,6}\s+.+$/gm) ?? []) add(h)
    for (const w of a.body.match(/(?<![A-Za-z])[a-z][a-z'-]*/g) ?? []) words.add(w)
  }
  for (const link of Object.values(ASK_LINKS)) add(link.label)
  return words
}

/** The miss log's query: only help-vocabulary words, in order, at most 60 characters. */
export function cleanQuery(query: string, vocabulary: ReadonlySet<string>): string {
  // An email, handle or anything with a digit goes whole, before its parts could match.
  const plainWords = query.split(/\s+/).filter((t) => !/[@\d]/.test(t))
  const kept = (
    plainWords
      .join(' ')
      .toLowerCase()
      .match(/[a-z][a-z'-]*/g) ?? []
  ).filter((w) => vocabulary.has(w))
  return kept.join(' ').slice(0, 60).trim()
}

const vocabularies = new WeakMap<readonly HelpArticle[], Set<string>>()

function vocabularyOf(articles: readonly HelpArticle[]): Set<string> {
  let v = vocabularies.get(articles)
  if (!v) {
    v = helpVocabulary(articles)
    vocabularies.set(articles, v)
  }
  return v
}

/** The 2–3 best articles the person can read, or [] (and a miss logged). */
export function searchHelp(
  ctx: Readable,
  articles: readonly HelpArticle[],
  query: string,
): HelpMatch[] {
  const words = keywords(query)
  const ranked = articles
    .filter((a) => canRead(ctx, HELP_CATALOG[a.path]))
    .map((a) => ({ a, s: words.length ? score(words, a) : 0 }))
    .filter((r) => r.s > 0)
    .sort((x, y) => y.s - x.s || x.a.title.localeCompare(y.a.title))
    .slice(0, 3)
  if (ranked.length === 0) {
    logger.warn('ask_help_miss', { query: cleanQuery(query, vocabularyOf(articles)) })
    return []
  }
  return ranked.map(({ a }, i) => ({
    title: a.title,
    path: a.path,
    link: HELP_CATALOG[a.path]?.link ?? null,
    excerpt: plain(a.body, i === 0 ? BEST_CHARS : OTHER_CHARS),
  }))
}
