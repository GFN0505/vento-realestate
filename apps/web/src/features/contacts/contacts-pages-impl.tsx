import { ContactPage } from './contact-page'
import { ContactsPage } from './contacts-page'
import { contactsRoute } from './contacts-route'

/** `/contacts` is the directory, `/contacts/<id>` a contact's profile: one route, one chunk. */
export function ContactsPages() {
  const { contactId } = contactsRoute.useParams()
  return contactId ? <ContactPage key={contactId} contactId={contactId} /> : <ContactsPage />
}
