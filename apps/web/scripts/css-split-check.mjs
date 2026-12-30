// The two stylesheets (src/styles.css for Home's first paint, src/styles/full.css for the rest;
// vite.config.ts, FULL_CSS) only look like one if both hold:
// 1. every utility of the first-paint sheet is in the full sheet too, with the same declarations
//    and in the same order (full.css comes later, so its copy decides, in single-sheet order);
// 2. every class named in Home's first-load code is in the first-paint sheet, so nothing on Home
//    waits for full.css.
// Returns a list of problems (empty when both hold).

/** Leaf rules as [context, selector, declarations], one per selector of a selector list. */
function leafRules(css) {
  const out = []
  const walk = (text, context) => {
    let depth = 0
    let start = 0
    let head = ''
    let bodyStart = 0
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') {
        if (depth === 0) {
          head = text.slice(start, i).trim()
          bodyStart = i + 1
        }
        depth++
      } else if (text[i] === '}') {
        depth--
        if (depth === 0) {
          const body = text.slice(bodyStart, i)
          if (head.startsWith('@') || body.includes('{')) walk(body, `${context}${head}|`)
          else for (const selector of splitList(head)) out.push([context, selector, body])
          start = i + 1
        }
      } else if (text[i] === ';' && depth === 0) start = i + 1
    }
  }
  walk(css, '')
  return out
}

/** Splits a selector list on its top-level commas. */
function splitList(selectors) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selectors.length; i++) {
    const c = selectors[i]
    if (c === '\\') i++
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      parts.push(selectors.slice(start, i))
      start = i + 1
    }
  }
  parts.push(selectors.slice(start))
  return parts.map((part) => part.trim())
}

const utilities = (css) => {
  const at = css.indexOf('@layer utilities{')
  return at < 0 ? '' : css.slice(at)
}

/** Class names in a stylesheet's utilities, unescaped (`.sm\:p-6` → `sm:p-6`, `.\32 xl` → `2xl`). */
function classNames(css) {
  const names = new Set()
  for (const [, selector] of leafRules(utilities(css)))
    for (const match of selector.matchAll(/\.((?:\\[0-9a-fA-F]{1,6} ?|\\.|[\w-])+)/g))
      names.add(
        match[1]
          .replace(/\\([0-9a-fA-F]{1,6}) ?/g, (_, hex) =>
            String.fromCodePoint(Number.parseInt(hex, 16)),
          )
          .replace(/\\(.)/g, '$1'),
      )
  return names
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * The parts of a built chunk that came from the sources `keep` accepts, read through its
 * sourcemap. Built code has no comments, and this drops the libraries and `cn`'s class tables.
 */
export function codeFrom(code, map, keep) {
  const lines = code.split('\n')
  const kept = map.sources.map((source) => keep(source))
  let source = 0
  let text = ''
  map.mappings.split(';').forEach((segments, row) => {
    const line = lines[row] ?? ''
    const starts = []
    let column = 0
    for (const segment of segments.split(',')) {
      if (!segment) continue
      const fields = []
      let value = 0
      let shift = 0
      for (const char of segment) {
        const digit = B64.indexOf(char)
        value += (digit & 31) << shift
        if (digit & 32) shift += 5
        else {
          fields.push(value & 1 ? -(value >> 1) : value >> 1)
          value = 0
          shift = 0
        }
      }
      column += fields[0]
      if (fields.length > 1) source += fields[1]
      starts.push([column, fields.length > 1 ? source : -1])
    }
    starts.forEach(([from, index], i) => {
      if (index >= 0 && kept[index])
        text += `${line.slice(from, starts[i + 1]?.[0] ?? line.length)} `
    })
  })
  return text
}

/** `words`: strings in that code that match a utility's name but are data (an upload's status). */
export function checkCssSplit({ firstPaintCss, fullCss, firstLoadCode, words = [] }) {
  const problems = []
  const full = leafRules(utilities(fullCss))
  let at = 0
  for (const [context, selector, body] of leafRules(utilities(firstPaintCss))) {
    while (at < full.length && (full[at][0] !== context || full[at][1] !== selector)) at++
    if (at === full.length) {
      problems.push(`${context}${selector} is not in full.css after the rule before it`)
      break
    }
    if (full[at][2] !== body) problems.push(`${context}${selector} differs in full.css`)
    at++
  }
  const firstPaint = classNames(firstPaintCss)
  const everywhere = classNames(fullCss)
  const tokens = new Set(firstLoadCode.split(/[\s"'`]+/))
  // Unquoted object keys (`cn({ hidden: closed })`) are classes too.
  for (const match of firstLoadCode.matchAll(/[{,]([A-Za-z_][\w-]*):/g)) tokens.add(match[1])
  for (const token of tokens)
    if (everywhere.has(token) && !firstPaint.has(token) && !words.includes(token))
      problems.push(`class "${token}" is in Home's first-load code but not in src/styles.css`)
  return problems
}
