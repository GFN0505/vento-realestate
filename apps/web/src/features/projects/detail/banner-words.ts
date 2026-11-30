import { ENCUMBRANCE_LABELS, ENCUMBRANCE_WORDS, type ProjectBanner } from '@vento/shared'

/*
 * The project's banners (spec "Banner"), from Land's rule on every read. A parcel in a company
 * the viewer can't see is never named; the mortgagee is never named (plan §13 risk 8).
 */
export function bannerText(b: ProjectBanner): { tone: 'rose' | 'amber'; text: string } {
  if (b.kind === 'encumbered') {
    return b.encumbranceType === 'mortgage'
      ? { tone: 'amber', text: `${b.parcelName} is mortgaged · sales aren't blocked` }
      : {
          tone: 'amber',
          text: `${ENCUMBRANCE_LABELS[b.encumbranceType]} on ${b.parcelName} · sales aren't blocked`,
        }
  }
  if (!b.parcelName) {
    return {
      tone: 'rose',
      text: `A ${ENCUMBRANCE_WORDS[b.encumbranceType]} on a parcel in a company you can't see blocks new sales on this project's units. Building work isn't affected.`,
    }
  }
  return {
    tone: 'rose',
    text: `${ENCUMBRANCE_LABELS[b.encumbranceType]} on ${b.parcelName} · new sales on this project's units are blocked until it's cleared. Building work isn't affected.`,
  }
}
