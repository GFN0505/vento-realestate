# 0039 · Our own class merge in `cn` instead of tailwind-merge

- **Date:** 2026-12-06
- **Status:** accepted (owner, 6 Dec 2026: trim Home's first load before Projects slice 4 PRs 5 and 7)

## Context
Home's first load was 199.8 KB gzipped against a 200 KB budget (199.8 KB is the working
ceiling), with Projects slice 4 PRs 5 and 7 still to add routes and code to it. tailwind-merge
cost 8.0 KB of that load. It knows every Tailwind utility, but the app only needs it for one job:
in `cn()`, a caller's `className` must override a component's own classes (`px-4` then `px-3`,
`text-sm` then `text-[13px]`), and the app overrides a few dozen kinds of utility.

## Decision
- `cn()` in `apps/web/src/lib/utils.ts` stays `clsx` plus a merge. The merge is ours: about 160
  lines that keep the last class of each group per variant and `!important`. It costs 2.2 KB in
  the bundle (Home: 199.8 → 193.9 KB). tailwind-merge is removed.
- **Groups covered:** padding and margin by side and axis (`p` overrides `px` and `pt`, `px`
  overrides `pl`, `pr`, `ps`, `pe`), inset and `top`/`left`…, gap and `gap-x/y`, `w`, `h`, `size`
  (overrides `w` and `h`), min/max sizes, text size, text colour, text alignment, text wrap, font
  weight and family, leading (also set by `text-sm/6`), tracking, background colour, border width
  and colour per side, border style, rounded and its sides, shadow and shadow colour, ring and
  ring offset (width, colour), outline (width, style, colour, offset), display (`line-clamp` too),
  position, z, opacity, cursor, overflow, flex, flex direction and wrap, grow, shrink, basis,
  order, justify, items, self and the `place-` shorthands, grid columns, column and row span and
  start, whitespace, word break, aspect, select, pointer events, translate, rotate, space,
  transition, duration, ease, resize and arbitrary properties (`[animation-delay:…]`).
- Variants are compared as a set (`dark:hover:` = `hover:dark:`) unless one is arbitrary;
  `[…]` and `(…)` values may contain `:` and `-`; a `/50` opacity doesn't change the group; a
  leading `-` (negative) is ignored for the group.
- **Unknown classes pass through untouched**, duplicates included, as clsx would.
- The tests in `utils.test.ts` pin what tailwind-merge 3.7.1 returned for 27 real call sites
  (button, badge, input, textarea, checkbox, dialog, sheet, dropdown, alert, field, label, OTP
  and more, with their callers' overrides) and 156 edge cases, and pin every known
  difference.

## Consequences
- **The groups list is ours to maintain.** A utility the list doesn't know degrades to both
  classes reaching the DOM, so CSS order decides, exactly as without any merge. Nothing is
  silently dropped. When an override doesn't take, add the group to `utils.ts` and a case to the
  test.
- A custom class whose name starts with a known prefix joins that group (`my-widget` is read as a
  vertical margin). Name custom utilities so they don't start with a Tailwind prefix, or add them
  to the exact list, as `pb-safe` is.
- Known differences from tailwind-merge, none used in the app when it was removed: `sr-only`
  doesn't override position, size, padding or margin; text decoration, underline offset, case,
  `tabular-nums`, `truncate`, visibility, `content-*`, animation, object fit, fill, origin,
  vertical align and scroll margin/padding pass through; `rounded-t` doesn't override
  `rounded-tl`; named and unnamed `@container` both stay.
- Checked before removal: every pair of the app's 2,370 class tokens (5.6 million pairs, with
  their variants) gave the same result as tailwind-merge except those differences, and so did all
  384 `cn()`/`cva()` calls with every branch joined and the 404 distinct inputs the web test
  suite produced at runtime.
- The More sheets pass `pb-[max(1rem,env(safe-area-inset-bottom))]` over the bottom sheet's
  `pb-safe`. tailwind-merge kept both and `pb-safe` won in CSS order, so the override never
  applied; the merge keeps that behaviour on purpose. Making the override work is a design change
  for the ui-designer.

## Alternatives considered
- **A trimmed `createTailwindMerge` config** (only the groups we use): saves about 3–4 KB, but the
  engine stays, and the config is just as much to maintain.
- **Slivers elsewhere** (route entries, moving `kpiNote` into a lazy chunk): 0.5–1 KB in total,
  not enough for two more PRs. They stay available as later trims (plan §8).
- **Raising the budget:** rejected; 200 KB is the agreed first-load budget for mid-range phones on
  weak networks.
