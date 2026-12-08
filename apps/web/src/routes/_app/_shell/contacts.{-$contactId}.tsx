import { createFileRoute, notFound } from '@tanstack/react-router'
import { ContactsRoute } from '@/features/contacts/contacts-pages'
import { prefetchContact, prefetchContacts } from '@/features/contacts/contacts-queries'
import { validateContactsSearch } from '@/features/contacts/contacts-search'
import { moduleGuard } from '@/features/shell/module-route'
import { isUuid } from '@/lib/search-params'

// Contacts (Sales slice 2, owner answer 9): the directory at `/contacts` and a contact's profile
// at `/contacts/<id>`, which is also a buyer's page. One route with an optional id rather than
// two: each route adds its preload list to Home's first load (plan §8). Organization-wide
// (decision 0036): no company switcher.
export const Route = createFileRoute('/_app/_shell/contacts/{-$contactId}')({
  staticData: { module: 'sales', orgWide: true },
  beforeLoad: moduleGuard('contacts'),
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateContactsSearch,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place. Sheets aren't
  // read, so opening one never refetches anything.
  loader: ({ context: { queryClient }, params: { contactId }, location }) => {
    if (contactId === undefined) return prefetchContacts(queryClient, location.search)
    if (!isUuid(contactId)) throw notFound()
    prefetchContact(queryClient, contactId)
  },
  component: ContactsRoute,
})
