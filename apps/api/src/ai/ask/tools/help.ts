import { helpArticles } from '../help/load'
import { searchHelp } from '../help/search'
import { withParts } from './parts'

// help_articles (spec "How it works" 6): how-to answers come only from the help articles the
// person can read. No match: the fixed no-help reply, with no links (the prompt's rule).

export const helpArticlesTool = withParts({
  name: 'help_articles',
  description:
    'Search Vento Real Estate’s help articles for how to do something. Answer how-to questions only from what this returns; never make up steps.',
  fields: { query: 'The task in a few words, e.g. "reschedule a payment plan".' },
  parts: {
    search: {
      says: 'the 2–3 best articles the person can read: title, text to follow and a link',
      feature: null,
      can: () => true,
      async run(ctx, input) {
        const matches = searchHelp(ctx, helpArticles(), input.query)
        if (matches.length === 0) return { articles: [], no_match: true }
        return {
          articles: matches.map((m) => ({
            title: m.title,
            text: m.excerpt,
            link: m.link ? ctx.links.mint(m.link, { label: m.title }) : null,
          })),
        }
      },
    },
  },
})
