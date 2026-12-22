import { type ClassValue, clsx } from 'clsx'

/**
 * Joins class names and lets a later Tailwind class override an earlier one in the same group
 * (`px-4` then `px-3`, `text-sm` then `text-[13px]`), per variant (`hover:`, `md:`, `dark:` …) and
 * `!important`. Replaces tailwind-merge to keep Home's first load in budget (decision 0039).
 *
 * The groups below cover the utilities this app overrides. A class outside them is kept as is, so
 * a missed group degrades to both classes reaching the DOM (plain clsx), never to a lost class.
 */
export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs))
}

/**
 * Utilities whose prefix alone is the group: `w-4`, `max-w-[42px]`, `justify-between`.
 * `text-shadow`, `bg-linear`, `border-spacing`, `inset-ring` … are listed so they aren't read as
 * a colour or an inset.
 */
const PLAIN = new Set(
  'w h size min-w min-h max-w max-h gap gap-x gap-y z opacity cursor justify items self place-content place-items place-self justify-items justify-self leading tracking grid-cols col-span col-start row-span row-start order basis grow shrink flex duration ease aspect whitespace select pointer-events overflow overflow-x overflow-y line-clamp translate-x translate-y rotate outline-offset space-x space-y transition resize break p m inset rounded rounded-t rounded-r rounded-b rounded-l rounded-s rounded-e rounded-tl rounded-tr rounded-br rounded-bl text-shadow bg-linear bg-radial bg-conic bg-clip bg-origin bg-blend border-spacing inset-ring inset-shadow'.split(
    ' ',
  ),
)

/**
 * A length (`border-2`, `text-[13px]`) sets the size or width; anything else is the colour.
 * `shadow-[inset_…]` and `bg-[url(…)]` count as lengths so they don't replace a colour.
 */
const SIZED = new Set('text bg border ring ring-offset outline shadow font'.split(' '))
const LENGTH = /^(\d|px$|\[(length:|[\d.]|calc|min|max|clamp|inset|url)|\(length:)/

/** `top-2` is `inset-t`, `start-0` is `inset-s`: the first letter names the side. */
const INSET = new Set(['top', 'right', 'bottom', 'left', 'start', 'end'])

/**
 * Whole classes and their group, as `group prefix-:names`. Group `.` is the class alone, which
 * nothing else overrides (background images and sizes, our `pb-safe` @utility: tailwind-merge left
 * it alone too, so the More sheets' later `pb-[max(1rem,…)]` still loses to it in CSS order).
 */
const EXACT = new Map<string, string>()
for (const row of [
  'display :block inline-block inline flex inline-flex grid inline-grid contents hidden flow-root table table-cell table-row table-column',
  'position :static fixed absolute relative sticky',
  'text text-:xs sm base lg xl',
  'text-a text-:left center right justify start end',
  'text-w text-:wrap nowrap balance pretty',
  'text-o text-:ellipsis clip',
  'font-w font-:thin light normal medium semibold bold extrabold black',
  'flex-d flex-:row col row-reverse col-reverse',
  'flex-w flex-:wrap nowrap wrap-reverse',
  'shadow shadow-:xs sm md lg xl none inner',
  'border-st border-:solid dashed dotted double hidden none',
  'outline-st outline-:solid dashed dotted double hidden none',
  '. bg-:none cover contain auto center top bottom fixed no-repeat repeat',
  '. :border-collapse border-separate ring-inset pb-safe',
]) {
  const [group, prefix, names] = row.split(/ (.*?):/)
  for (const name of (names as string).split(' ')) {
    EXACT.set(prefix + name, group === '.' ? prefix + name : (group as string))
  }
}

/** Earlier groups a group removes: `p` removes `px` and `pt`, `px` removes `pl` and `pr` … */
const CONFLICTS: Record<string, string[]> = {
  size: ['w', 'h'],
  gap: ['gap-x', 'gap-y'],
  overflow: ['overflow-x', 'overflow-y'],
  flex: ['basis', 'grow', 'shrink'],
  'line-clamp': ['display', 'overflow'],
  'place-content': ['justify'],
  'place-items': ['items', 'justify-items'],
  'place-self': ['self', 'justify-self'],
  // Corners (`rounded-tl-md`) have groups of their own that no other rounded class overrides.
  rounded: [...'trblse'].map((side) => `rounded-${side}`),
}
for (const [g, end = ''] of ['p', 'm', 'inset-', 'border-', 'border-/-c'].map((r) =>
  r.split('/'),
)) {
  const sides = (list: string) => [...list].map((s) => g + s + end)
  if (g !== 'border-') for (const s of sides('xysetrbl')) PLAIN.add(s)
  CONFLICTS[(g as string).replace(/-$/, '') + end] = sides('xysetrbl')
  CONFLICTS[`${g}x${end}`] = sides('rlse')
  CONFLICTS[`${g}y${end}`] = sides('tb')
}

/** `hover:md:px-4!` → its variant key and the groups it sets, or undefined when unknown. */
function classify(cls: string): [string, string[]] | undefined {
  const variants: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < cls.length; i++) {
    const c = cls[i]
    if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === ':' && !depth) {
      variants.push(cls.slice(start, i))
      start = i + 1
    }
  }
  const raw = cls.slice(start)
  const base = raw.replace(/^!|!$/g, '').replace(/^-/, '')
  // `w-[42px]` is `w-` and `[42px]`; a `/50` opacity or `/6` line height doesn't change the group.
  const at = base.search(/[[(]/)
  const head = (at < 0 ? base : base.slice(0, at)).replace(/\/.*/, '')
  const parts = head.split('-')
  const two = `${parts[0]}-${parts[1]}`
  const n = PLAIN.has(two) || SIZED.has(two) || /^border-[xysetrbl]$/.test(two) ? 2 : 1
  const prefix = parts.slice(0, n).join('-')
  const value = parts.slice(n).join('-') + (at < 0 ? '' : base.slice(at))
  const colon = base.indexOf(':')
  let group =
    EXACT.get(head) ??
    (INSET.has(prefix)
      ? `inset-${prefix[0]}`
      : PLAIN.has(prefix)
        ? prefix
        : SIZED.has(prefix) || n > 1
          ? !value || LENGTH.test(value)
            ? prefix
            : `${prefix}-c`
          : base[0] === '[' && colon > 1
            ? base.slice(0, colon) // an arbitrary property: `[animation-delay:60ms]`
            : undefined)
  if (!group) return undefined
  if (group === 'font') group = 'font-w' // `font-[550]` is a weight; `font-heading` is `font-c`
  // Variant order doesn't matter (`dark:hover:` = `hover:dark:`) unless one is arbitrary.
  if (!variants.some((v) => v[0] === '[')) variants.sort()
  const groups = [group, ...(CONFLICTS[group] ?? [])]
  // `text-sm/6` sets the line height too.
  if (group === 'text' && /\/[^\])]*$/.test(base)) groups.push('leading')
  return [`${variants.join(':')}${/^!|!$/.test(raw) ? '!' : ''}:`, groups]
}

const cache = new Map<string, string>()

/** Keeps the last class of each group per variant; unknown classes are all kept, in order. */
export function mergeClasses(list: string): string {
  const cached = cache.get(list)
  if (cached !== undefined) return cached
  const seen = new Set<string>()
  const kept: string[] = []
  const classes = list.split(/\s+/)
  for (let i = classes.length - 1; i >= 0; i--) {
    const cls = classes[i]
    if (!cls) continue
    const hit = classify(cls)
    if (hit) {
      const [key, groups] = hit
      if (seen.has(key + groups[0])) continue
      for (const g of groups) seen.add(key + g)
    }
    kept.push(cls)
  }
  const merged = kept.reverse().join(' ')
  if (cache.size > 500) cache.clear()
  cache.set(list, merged)
  return merged
}
